"""Persisted remote layouts and OpenBeken's IR wire format."""

import re
from typing import Annotated, Literal
from uuid import uuid4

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
Id = Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{32}$")]
Label = Annotated[str, StringConstraints(strip_whitespace=True, max_length=40)]
Glyph = Annotated[str, StringConstraints(pattern=r"^[a-z-]{0,20}$")]


def new_id():
    return uuid4().hex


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

    def payload(self, repeats=0) -> str:
        # drv_ir.cpp parses *all* numeric fields in base 16, including bit count.
        return f"{self.protocol}-{self.address:X}-{self.command:X}-{repeats:X}-{self.bits:X}"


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


class Playback(BaseModel):
    repeats: StrictInt = Field(default=0, ge=0, le=4)
    gap_ms: float | None = Field(default=None, ge=8, le=200)

    def adjusted(self, code):
        if not isinstance(code, RawCode):
            return code
        if not self.repeats and self.gap_ms is None:
            return code
        gap = -round((self.gap_ms or 40) * 20) * 50
        timings = [gap if self.gap_ms and t <= -8000 else t for t in code.timings]
        # Keep the original recording. Build and validate the actual packet,
        # including a silent interval between each additional copy.
        return RawCode(modulation=code.modulation, timings=timings + ([gap] + timings) * self.repeats)


class Transmission(Device, Playback):
    code: Code | RawCode

    @model_validator(mode="after")
    def validate_packet(self):
        self.adjusted(self.code)
        return self


class Button(Playback):
    id: Id = Field(default_factory=new_id)
    name: Name
    x: Position
    y: Position
    w: Size
    h: Size
    shape: Literal["rect", "ellipse"] = "rect"
    opacity: Position = 0
    color: Annotated[str, StringConstraints(pattern=r"^#[0-9a-fA-F]{6}$")] = "#5a46f0"
    show_label: bool = False
    favorite: bool = False
    expose: bool = False
    repeat: bool = False
    alias: Label = ""
    icon: Glyph = ""
    group: Label = ""
    column: StrictInt = Field(default=0, ge=0, le=3)
    span: StrictInt = Field(default=1, ge=1, le=3)
    tall: bool = False
    locked: bool = False
    confirm: bool = False
    code: Code | RawCode | None = None

    @model_validator(mode="after")
    def inside_image(self):
        if self.column + self.span > 4:
            raise ValueError("Il comando supera la larghezza della griglia.")
        if self.x + self.w > 1.000001 or self.y + self.h > 1.000001:
            raise ValueError("Tasto fuori dall'immagine")
        self.adjusted(self.code)
        return self


class Display(BaseModel):
    virtual: bool = False
    room: Label = ""
    category: Label = ""
    alias: Label = ""
    icon: Glyph = ""


class Remote(Device):
    model_config = ConfigDict(extra="forbid")
    name: Name
    revision: int = Field(ge=1)
    buttons: list[Button] = Field(max_length=250)
    display: Display = Field(default_factory=Display)

    @model_validator(mode="after")
    def distinct_ids(self):
        if len({button.id for button in self.buttons}) != len(self.buttons):
            raise ValueError("Identificativo tasto duplicato.")
        return self


class RemoteEdit(Remote):
    photo: str | None = Field(default=None, max_length=23_000_000)


class KeyRef(BaseModel):
    remote_id: Id
    button_id: Id


class Step(KeyRef):
    delay_ms: StrictInt = Field(default=0, ge=0, le=10000)


class Macro(BaseModel):
    name: Name
    revision: int = Field(default=1, ge=1)
    steps: list[Step] = Field(min_length=1, max_length=30)
    expose: bool = False

    @model_validator(mode="after")
    def bounded_delay(self):
        if sum(step.delay_ms for step in self.steps) > 30000:
            raise ValueError("Le attese della macro superano 30 secondi.")
        return self


class Control(KeyRef):
    slot: Literal[
        "power", "back", "home", "up", "left", "ok", "right", "down", "channel-up", "channel-down",
        "prev", "play", "next", "audio-power", "minus", "mute", "plus", "extra",
    ]


class Activity(BaseModel):
    name: Name
    revision: int = Field(default=1, ge=1)
    room: Label = ""
    kind: Literal["cinema", "music", "custom"] = "custom"
    macro_id: Id | None = None
    controls: list[Control] = Field(min_length=1, max_length=60)

    @model_validator(mode="after")
    def distinct_slots(self):
        fixed = [c.slot for c in self.controls if c.slot != "extra"]
        if len(set(fixed)) != len(fixed):
            raise ValueError("Posizione già assegnata.")
        return self


class WebAction(BaseModel):
    revision: int = Field(ge=1)
    confirmed: bool = False
    activity_id: Id | None = None
    activity_revision: int | None = None


class Press(WebAction, KeyRef):
    """Normal playback never takes an IR packet from the browser."""


class RunMacro(WebAction):
    remotes: dict[Id, int]


class TestSignal(Transmission):
    """New captures and unsaved editor changes have no stored packet yet."""
    remote_id: Id
    revision: int = Field(ge=1)
