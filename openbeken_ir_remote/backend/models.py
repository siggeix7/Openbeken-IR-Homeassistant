"""Persisted remote layouts and OpenBeken's IR wire format."""

import re
from typing import Annotated, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictInt,
    StringConstraints,
    model_validator,
)

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]
Topic = Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,63}$")]
Position = Annotated[float, Field(ge=0, le=1)]
Size = Annotated[float, Field(gt=0, le=1)]


class Device(BaseModel):
    device: Topic


class Code(BaseModel):
    # Protocol names accepted by IRsend::write for address/command data.
    # A hash or a pulse-distance description alone cannot be replayed.
    protocol: Literal[
        "NEC", "NEC2", "SAMSUNG", "SAMSUNGLG", "SONY", "PANASONIC",
        "DENON", "SHARP", "LG", "JVC", "RC5", "RC6", "KASEIKYO_JVC",
        "KASEIKYO_DENON", "KASEIKYO_SHARP", "KASEIKYO_MITSUBISHI",
        "ONKYO", "APPLE", "BOSEWAVE", "LEGO",
    ]
    address: int = Field(ge=0, le=65535)
    command: int = Field(ge=0, le=65535)
    bits: int = Field(ge=1, le=64)

    def payload(self) -> str:
        # drv_ir.cpp parses *all* numeric fields in base 16, including bit count.
        return f"{self.protocol}-{self.address:X}-{self.command:X}-0-{self.bits:X}"


RECEIVED = re.compile(
    r"IR_([\w&]+)\s+0x([0-9a-f]{1,4})\s+0x([0-9a-f]{1,4})\s+([012])"
    r"(?:\s+\((\d{1,3}) bits\))?", re.IGNORECASE | re.ASCII,
)


def decode_ir(payload: bytes) -> Code | None:
    """Ignore noise and held-key repeats. Report a recognized but unusable frame."""
    data = payload.decode("ascii", errors="ignore").strip()
    if data.upper().startswith("IR_UNKNOWN "):
        raise ValueError("Il dispositivo non riconosce il protocollo di questo tasto.")
    match = RECEIVED.fullmatch(data)
    if not match:
        return None
    protocol, address, command, repeat, bits = match.groups()
    if repeat != "0":
        return None
    if not bits:
        raise ValueError("Manca il numero di bit nel messaggio IR. Verifica il firmware OpenBeken.")
    try:
        return Code(protocol=protocol.upper(), address=int(address, 16),
                    command=int(command, 16), bits=int(bits))
    except ValueError as exc:
        raise ValueError(f"Segnale {protocol} non riproducibile con IRSend.") from exc


class RawCode(BaseModel):
    """Signed microseconds from OpenBeken IR_Proxy, with a mark at both ends."""

    model_config = ConfigDict(extra="forbid")
    protocol: Literal["RAW"] = "RAW"
    modulation: Literal[38000]
    timings: list[StrictInt] = Field(min_length=3, max_length=700)

    def payload(self) -> str:
        return self.model_dump_json(exclude={"protocol"})

    @model_validator(mode="after")
    def replayable(self):
        if len(self.timings) % 2 == 0:
            raise ValueError("Il segnale deve terminare con un impulso.")
        for i, duration in enumerate(self.timings):
            if not (50 <= duration <= 50000 if i % 2 == 0 else -200000 <= duration <= -50):
                raise ValueError("Sequenza di impulsi e pause non valida.")
        # 1.18.326: drv_ir_proxy.c accepts up to 700 durations, but new_mqtt.c
        # copies incoming payloads into a 2048-byte buffer including the final NUL.
        if self.duration_us > 500000 or len(self.payload()) > 2047:
            raise ValueError("Sequenza troppo lunga per IR_Proxy.")
        return self

    @property
    def duration_us(self):
        return sum(map(abs, self.timings))


class Transmission(Device):
    code: Code | RawCode


class Button(BaseModel):
    name: Name
    x: Position
    y: Position
    w: Size
    h: Size
    shape: Literal["rect", "ellipse"] = "rect"
    opacity: Position = 0
    repeat: bool = False
    code: Code | RawCode | None = None

    @model_validator(mode="after")
    def inside_image(self):
        if self.x + self.w > 1.000001 or self.y + self.h > 1.000001:
            raise ValueError("Tasto fuori dall'immagine")
        return self


class Remote(Device):
    model_config = ConfigDict(extra="forbid")
    name: Name
    revision: int = Field(ge=1)
    buttons: list[Button] = Field(max_length=250)
