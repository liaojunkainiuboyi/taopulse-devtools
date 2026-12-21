"""
TaoPulse — Live Subtensor HTTPS JSON-RPC Client & Substrate Storage Decoder.

Pure Python stdlib implementation (zero external dependencies):
- XXHash64 / Twox64 / Twox64Concat / Twox128 (Substrate pallet/item hashers)
- Blake2b-128 / Blake2b-128Concat (Substrate storage map hashers)
- Identity hasher & SCALE little-endian decoders (u16, u64, bool, I96F32, u16 pairs)
- Persistent HTTP/HTTPS JSON-RPC 2.0 client with batching for Bittensor Finney & Testnet
"""

from __future__ import annotations

import hashlib
import http.client
import json
import ssl
import struct
import time
import urllib.parse
from dataclasses import asdict, dataclass
from typing import Any, Dict, List, Optional, Sequence, Tuple, Union

# ---------------------------------------------------------------------------
# Constants & Network Endpoints
# ---------------------------------------------------------------------------

RAO_PER_TAO: int = 1_000_000_000  # 1 TAO = 1e9 RAO
U16_MAX: int = 65_535
FIXED_I96F32_SCALE: float = float(1 << 32)

NETWORK_ENDPOINTS: Dict[str, str] = {
    "finney": "https://entrypoint-finney.opentensor.ai:443",
    "mainnet": "https://entrypoint-finney.opentensor.ai:443",
    "testnet": "https://test.finney.opentensor.ai:443",
}

# XXHash64 constants (exact Cyan4973 xxHash specification)
_PRIME64_1 = 11400714785074694791
_PRIME64_2 = 14029467366897019727
_PRIME64_3 = 1609587929392839161
_PRIME64_4 = 9650029242287828579
_PRIME64_5 = 2870177450012600261
_MASK64 = 0xFFFFFFFFFFFFFFFF


class SubtensorRPCError(RuntimeError):
    """Raised when a Subtensor JSON-RPC call fails or returns an RPC error."""


# ---------------------------------------------------------------------------
# Pure-Python XXHash64 / Twox64 / Twox128 / Blake2b-128Concat Builders
# ---------------------------------------------------------------------------

def _rotl64(value: int, shift: int) -> int:
    return ((value << shift) | (value >> (64 - shift))) & _MASK64


def _xxh64_round(acc: int, lane: int) -> int:
    acc = (acc + lane * _PRIME64_2) & _MASK64
    acc = _rotl64(acc, 31)
    return (acc * _PRIME64_1) & _MASK64


def _xxh64_merge_round(acc: int, val: int) -> int:
    val = _xxh64_round(0, val)
    acc ^= val
    return (acc * _PRIME64_1 + _PRIME64_4) & _MASK64


def xxhash64(data: Union[bytes, bytearray, memoryview], seed: int = 0) -> int:
    """Compute exact 64-bit xxHash (XXH64) digest as an unsigned int."""
    buf = bytes(data)
    length = len(buf)
    idx = 0

    if length >= 32:
        v1 = (seed + _PRIME64_1 + _PRIME64_2) & _MASK64
        v2 = (seed + _PRIME64_2) & _MASK64
        v3 = seed & _MASK64
        v4 = (seed - _PRIME64_1) & _MASK64
        limit = length - 32
        while idx <= limit:
            k1, k2, k3, k4 = struct.unpack_from("<4Q", buf, idx)
            v1 = _xxh64_round(v1, k1)
            v2 = _xxh64_round(v2, k2)
            v3 = _xxh64_round(v3, k3)
            v4 = _xxh64_round(v4, k4)
            idx += 32

        h64 = (
            _rotl64(v1, 1)
            + _rotl64(v2, 7)
            + _rotl64(v3, 12)
            + _rotl64(v4, 18)
        ) & _MASK64
        h64 = _xxh64_merge_round(h64, v1)
        h64 = _xxh64_merge_round(h64, v2)
        h64 = _xxh64_merge_round(h64, v3)
        h64 = _xxh64_merge_round(h64, v4)
    else:
        h64 = (seed + _PRIME64_5) & _MASK64

    h64 = (h64 + length) & _MASK64

    while idx + 8 <= length:
        k1 = struct.unpack_from("<Q", buf, idx)[0]
        h64 ^= _xxh64_round(0, k1)
        h64 = (_rotl64(h64, 27) * _PRIME64_1 + _PRIME64_4) & _MASK64
        idx += 8

    while idx + 4 <= length:
        k1 = struct.unpack_from("<I", buf, idx)[0]
        h64 ^= (k1 * _PRIME64_1) & _MASK64
        h64 = (_rotl64(h64, 23) * _PRIME64_2 + _PRIME64_3) & _MASK64
        idx += 4

    while idx < length:
        h64 ^= (buf[idx] * _PRIME64_5) & _MASK64
        h64 = (_rotl64(h64, 11) * _PRIME64_1) & _MASK64
        idx += 1

    # Avalanche finalizer
    h64 ^= h64 >> 33
    h64 = (h64 * _PRIME64_2) & _MASK64
    h64 ^= h64 >> 29
    h64 = (h64 * _PRIME64_3) & _MASK64
    h64 ^= h64 >> 32
    return h64


def _to_bytes(data: Union[str, bytes, bytearray]) -> bytes:
    return data.encode("utf-8") if isinstance(data, str) else bytes(data)


def twox64(data: Union[str, bytes, bytearray], seed: int = 0) -> str:
    """Substrate Twox64: little-endian 8-byte hex digest of xxHash64(data, seed)."""
    raw = _to_bytes(data)
    return struct.pack("<Q", xxhash64(raw, seed)).hex()


def twox64_concat(raw_key: bytes) -> str:
    """Substrate Twox64Concat: Twox64(key, seed=0) || raw_key (hex)."""
    return twox64(raw_key, 0) + raw_key.hex()


def twox128(data: Union[str, bytes, bytearray]) -> str:
    """Substrate Twox128: Twox64(data, seed=0) || Twox64(data, seed=1) in little-endian hex."""
    raw = _to_bytes(data)
    return struct.pack("<2Q", xxhash64(raw, 0), xxhash64(raw, 1)).hex()


def blake2b_128(data: Union[str, bytes, bytearray]) -> str:
    """Substrate Blake2_128: 16-byte Blake2b digest in lowercase hex."""
    return hashlib.blake2b(_to_bytes(data), digest_size=16).hexdigest()


def blake2b_128_concat(raw_key: bytes) -> str:
    """Substrate Blake2_128Concat: blake2b_128(raw_key) || raw_key (hex)."""
    return blake2b_128(raw_key) + raw_key.hex()


def encode_u16_le(value: int) -> bytes:
    """Encode an unsigned 16-bit integer (e.g., Bittensor NetUid) in SCALE little-endian."""
    if not (0 <= value <= U16_MAX):
        raise ValueError(f"u16 out of range: {value}")
    return struct.pack("<H", value)


def build_storage_key(
    pallet: str,
    item: str,
    key_bytes: Optional[bytes] = None,
    hasher: str = "identity",
) -> str:
    """
    Build a Substrate storage key:
      0x + Twox128(pallet) + Twox128(item) + [hashed_key]

    Supported hashers:
      - "none" / None (for StorageValue)
      - "identity" (raw SCALE key bytes; used by SubtensorModule NetUid maps like SubnetTAO)
      - "blake2_128_concat" (used by SubtensorModule::LiquidAlphaOn, etc.)
      - "twox64_concat"
    """
    prefix = "0x" + twox128(pallet) + twox128(item)
    if key_bytes is None:
        return prefix

    h = hasher.lower()
    if h == "identity":
        return prefix + key_bytes.hex()
    if h in ("blake2_128_concat", "blake2b_128_concat"):
        return prefix + blake2b_128_concat(key_bytes)
    if h == "twox64_concat":
        return prefix + twox64_concat(key_bytes)
    if h == "blake2_128":
        return prefix + blake2b_128(key_bytes)
    if h == "twox64":
        return prefix + twox64(key_bytes, 0)
    raise ValueError(f"Unsupported Substrate hasher: {hasher!r}")


# ---------------------------------------------------------------------------
# SCALE Little-Endian Decoders
# ---------------------------------------------------------------------------

def _hex_to_bytes(hex_val: Optional[str]) -> Optional[bytes]:
    if not hex_val:
        return None
    cleaned = hex_val[2:] if hex_val.startswith(("0x", "0X")) else hex_val
    if not cleaned:
        return None
    return bytes.fromhex(cleaned)


def rao_to_tao(rao: int) -> float:
    """Convert RAO integer units (1e-9 TAO) to TAO float."""
    return float(rao) / float(RAO_PER_TAO)


def decode_u16(hex_val: Optional[str]) -> Optional[int]:
    """Decode SCALE little-endian u16."""
    raw = _hex_to_bytes(hex_val)
    if raw is None or len(raw) < 2:
        return None
    return struct.unpack_from("<H", raw, 0)[0]


def decode_u64(hex_val: Optional[str]) -> Optional[int]:
    """Decode SCALE little-endian u64 (used for RAO balances/reserves)."""
    raw = _hex_to_bytes(hex_val)
    if raw is None or len(raw) < 8:
        return None
    return struct.unpack_from("<Q", raw, 0)[0]


def decode_bool(hex_val: Optional[str]) -> Optional[bool]:
    """Decode SCALE bool (single byte 0x00 / 0x01)."""
    raw = _hex_to_bytes(hex_val)
    if raw is None or len(raw) < 1:
        return None
    return raw[0] != 0


def decode_i96f32(hex_val: Optional[str]) -> Optional[float]:
    """Decode Substrate fixed::types::I96F32 (signed 128-bit LE / 2^32, used by SubnetMovingPrice)."""
    raw = _hex_to_bytes(hex_val)
    if raw is None or len(raw) < 16:
        return None
    signed_val = int.from_bytes(raw[:16], byteorder="little", signed=True)
    return signed_val / FIXED_I96F32_SCALE


def decode_u16_pair(hex_val: Optional[str]) -> Optional[Tuple[int, int]]:
    """Decode SCALE tuple (u16, u16) (used by SubtensorModule::AlphaValues)."""
    raw = _hex_to_bytes(hex_val)
    if raw is None or len(raw) < 4:
        return None
    return struct.unpack_from("<2H", raw, 0)


# ---------------------------------------------------------------------------
# Structured Snapshot Models
# ---------------------------------------------------------------------------

@dataclass
class NetworkSnapshot:
    network: str
    endpoint: str
    chain: str
    node_version: str
    spec_name: str
    spec_version: int
    block_number: int
    block_hash_parent: str
    peers: int
    is_syncing: bool
    total_networks: int
    total_issuance_rao: Optional[int]
    total_issuance_tao: Optional[float]
    total_stake_rao: Optional[int]
    total_stake_tao: Optional[float]
    latency_ms: float

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass
class SubnetOnChainState:
    netuid: int
    tao_in_rao: int
    tao_in: float
    alpha_in_rao: int
    alpha_in: float
    alpha_out_rao: int
    alpha_out: float
    spot_price: float
    moving_price: Optional[float]
    moving_price_spread_pct: Optional[float]
    pool_k: float
    total_alpha: float
    market_cap_tao: float
    tempo: Optional[int]
    subnetwork_n: Optional[int]
    subnet_mechanism: Optional[int]
    min_allowed_weights: Optional[int]
    max_weights_limit_u16: Optional[int]
    max_weights_limit: Optional[float]
    kappa_u16: Optional[int]
    kappa: Optional[float]
    commit_reveal_enabled: Optional[bool]
    liquid_alpha_enabled: Optional[bool]
    alpha_low: Optional[float]
    alpha_high: Optional[float]
    storage_keys: Dict[str, str]

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


# ---------------------------------------------------------------------------
# Live Subtensor HTTPS JSON-RPC 2.0 Client
# ---------------------------------------------------------------------------

class SubtensorRPCClient:
    """
    Zero-dependency Substrate HTTPS JSON-RPC client for Bittensor Finney & Testnet.

    Supports both single RPC calls and batched JSON-RPC requests over a reusable
    HTTP/HTTPS keep-alive connection for low-latency live queries.
    """

    def __init__(
        self,
        network: str = "finney",
        endpoint: Optional[str] = None,
        timeout: float = 15.0,
    ) -> None:
        self.network = network.lower()
        if endpoint is not None:
            self.endpoint = endpoint
        elif self.network in NETWORK_ENDPOINTS:
            self.endpoint = NETWORK_ENDPOINTS[self.network]
        else:
            raise ValueError(
                f"Unknown network {network!r}. Choose from {sorted(NETWORK_ENDPOINTS)} or pass endpoint=..."
            )
        self.timeout = timeout
        self._parsed = urllib.parse.urlparse(self.endpoint)
        self._host = self._parsed.hostname or ""
        self._scheme = (self._parsed.scheme or "https").lower()
        self._port = self._parsed.port or (443 if self._scheme == "https" else 80)
        self._path = self._parsed.path or "/"
        self._req_id = 0
        self._conn: Optional[http.client.HTTPConnection] = None

    def _next_id(self) -> int:
        self._req_id += 1
        return self._req_id

    def _get_connection(self) -> http.client.HTTPConnection:
        if self._conn is None:
            if self._scheme == "https":
                ctx = ssl.create_default_context()
                self._conn = http.client.HTTPSConnection(
                    self._host, self._port, timeout=self.timeout, context=ctx
                )
            else:
                self._conn = http.client.HTTPConnection(
                    self._host, self._port, timeout=self.timeout
                )
        return self._conn

    def close(self) -> None:
        if self._conn is not None:
            try:
                self._conn.close()
            except Exception:
                pass
            self._conn = None

    def __enter__(self) -> "SubtensorRPCClient":
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self.close()

    def _post_json(self, payload: Any) -> Any:
        body = json.dumps(payload).encode("utf-8")
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": "TaoPulse/1.0 (Bittensor-DevTools)",
            "Connection": "keep-alive",
        }

        last_err: Optional[Exception] = None
        for attempt in range(2):
            conn = self._get_connection()
            try:
                conn.request("POST", self._path, body=body, headers=headers)
                resp = conn.getresponse()
                raw = resp.read()
                if resp.status != 200:
                    raise SubtensorRPCError(
                        f"HTTP {resp.status} from {self.endpoint}: {raw[:240].decode('utf-8', 'replace')}"
                    )
                return json.loads(raw.decode("utf-8"))
            except (http.client.HTTPException, OSError, TimeoutError) as exc:
                last_err = exc
                self.close()
                if attempt == 0:
                    continue
                raise SubtensorRPCError(
                    f"RPC transport error calling {self.endpoint}: {exc}"
                ) from exc
        raise SubtensorRPCError(f"RPC call failed: {last_err}")

    def call(self, method: str, params: Optional[Sequence[Any]] = None) -> Any:
        """Execute a single JSON-RPC 2.0 call and return its result."""
        req = {
            "jsonrpc": "2.0",
            "id": self._next_id(),
            "method": method,
            "params": list(params) if params is not None else [],
        }
        data = self._post_json(req)
        if not isinstance(data, dict):
            raise SubtensorRPCError(f"Unexpected RPC response format for {method}: {data!r}")
        if "error" in data and data["error"] is not None:
            raise SubtensorRPCError(f"RPC error in {method}: {data['error']}")
        return data.get("result")

    def call_batch(self, calls: Sequence[Tuple[str, Sequence[Any]]]) -> List[Any]:
        """Execute multiple JSON-RPC calls in a single HTTPS round-trip."""
        if not calls:
            return []
        reqs = []
        id_to_index: Dict[int, int] = {}
        for idx, (method, params) in enumerate(calls):
            rid = self._next_id()
            id_to_index[rid] = idx
            reqs.append(
                {
                    "jsonrpc": "2.0",
                    "id": rid,
                    "method": method,
                    "params": list(params),
                }
            )
        responses = self._post_json(reqs)
        if not isinstance(responses, list):
            raise SubtensorRPCError(f"Expected list response for batch RPC, got: {type(responses).__name__}")

        results: List[Any] = [None] * len(calls)
        for item in responses:
            rid = item.get("id")
            if rid not in id_to_index:
                continue
            idx = id_to_index[rid]
            if "error" in item and item["error"] is not None:
                raise SubtensorRPCError(
                    f"Batch RPC error in {calls[idx][0]}: {item['error']}"
                )
            results[idx] = item.get("result")
        return results

    # --- Standard Substrate RPC Methods ---

    def system_chain(self) -> str:
        return str(self.call("system_chain"))

    def system_version(self) -> str:
        return str(self.call("system_version"))

    def system_health(self) -> Dict[str, Any]:
        return dict(self.call("system_health") or {})

    def chain_get_header(self) -> Dict[str, Any]:
        return dict(self.call("chain_getHeader") or {})

    def state_get_runtime_version(self) -> Dict[str, Any]:
        return dict(self.call("state_getRuntimeVersion") or {})

    def state_get_storage(self, storage_key: str) -> Optional[str]:
        return self.call("state_getStorage", [storage_key])

    def state_get_keys_paged(
        self, prefix: str, count: int = 10, start_key: Optional[str] = None
    ) -> List[str]:
        params: List[Any] = [prefix, count]
        if start_key is not None:
            params.append(start_key)
        return list(self.call("state_getKeysPaged", params) or [])

    # --- High-Level Bittensor Subtensor Queries ---

    def get_network_overview(self) -> NetworkSnapshot:
        """Query chain metadata, block height, runtime version, and global TAO supply/networks in 1 batch."""
        k_total_networks = build_storage_key("SubtensorModule", "TotalNetworks")
        k_total_issuance = build_storage_key("SubtensorModule", "TotalIssuance")
        k_total_stake = build_storage_key("SubtensorModule", "TotalStake")

        t0 = time.perf_counter()
        results = self.call_batch(
            [
                ("system_chain", []),
                ("system_version", []),
                ("system_health", []),
                ("chain_getHeader", []),
                ("state_getRuntimeVersion", []),
                ("state_getStorage", [k_total_networks]),
                ("state_getStorage", [k_total_issuance]),
                ("state_getStorage", [k_total_stake]),
            ]
        )
        latency_ms = (time.perf_counter() - t0) * 1000.0

        chain, version, health, header, runtime, raw_nets, raw_issuance, raw_stake = results
        block_hex = (header or {}).get("number", "0x0")
        block_number = int(block_hex, 16)
        parent_hash = str((header or {}).get("parentHash", ""))

        total_networks = decode_u16(raw_nets) or 0
        issuance_rao = decode_u64(raw_issuance)
        stake_rao = decode_u64(raw_stake)

        return NetworkSnapshot(
            network=self.network,
            endpoint=self.endpoint,
            chain=str(chain),
            node_version=str(version),
            spec_name=str((runtime or {}).get("specName", "")),
            spec_version=int((runtime or {}).get("specVersion", 0)),
            block_number=block_number,
            block_hash_parent=parent_hash,
            peers=int((health or {}).get("peers", 0)),
            is_syncing=bool((health or {}).get("isSyncing", False)),
            total_networks=total_networks,
            total_issuance_rao=issuance_rao,
            total_issuance_tao=rao_to_tao(issuance_rao) if issuance_rao is not None else None,
            total_stake_rao=stake_rao,
            total_stake_tao=rao_to_tao(stake_rao) if stake_rao is not None else None,
            latency_ms=round(latency_ms, 2),
        )

    def get_subnet_state(self, netuid: int) -> SubnetOnChainState:
        """
        Query live on-chain Dynamic TAO (dTAO) pool reserves & Yuma hyperparameters
        for a given `netuid` in a single batched HTTPS JSON-RPC round-trip.

        Note on Subtensor storage hashers (verified live on node-subtensor 600):
        - SubnetTAO, SubnetAlphaIn, SubnetAlphaOut, SubnetMovingPrice, Tempo,
          SubnetworkN, SubnetMechanism, MinAllowedWeights, MaxWeightsLimit,
          Kappa, CommitRevealWeightsEnabled, AlphaValues use Identity(u16_le).
        - LiquidAlphaOn uses Blake2_128Concat(u16_le).
        """
        raw_netuid = encode_u16_le(netuid)

        keys = {
            "SubnetTAO": build_storage_key("SubtensorModule", "SubnetTAO", raw_netuid, hasher="identity"),
            "SubnetAlphaIn": build_storage_key("SubtensorModule", "SubnetAlphaIn", raw_netuid, hasher="identity"),
            "SubnetAlphaOut": build_storage_key("SubtensorModule", "SubnetAlphaOut", raw_netuid, hasher="identity"),
            "SubnetMovingPrice": build_storage_key("SubtensorModule", "SubnetMovingPrice", raw_netuid, hasher="identity"),
            "Tempo": build_storage_key("SubtensorModule", "Tempo", raw_netuid, hasher="identity"),
            "SubnetworkN": build_storage_key("SubtensorModule", "SubnetworkN", raw_netuid, hasher="identity"),
            "SubnetMechanism": build_storage_key("SubtensorModule", "SubnetMechanism", raw_netuid, hasher="identity"),
            "MinAllowedWeights": build_storage_key("SubtensorModule", "MinAllowedWeights", raw_netuid, hasher="identity"),
            "MaxWeightsLimit": build_storage_key("SubtensorModule", "MaxWeightsLimit", raw_netuid, hasher="identity"),
            "Kappa": build_storage_key("SubtensorModule", "Kappa", raw_netuid, hasher="identity"),
            "CommitRevealWeightsEnabled": build_storage_key(
                "SubtensorModule", "CommitRevealWeightsEnabled", raw_netuid, hasher="identity"
            ),
            "LiquidAlphaOn": build_storage_key(
                "SubtensorModule", "LiquidAlphaOn", raw_netuid, hasher="blake2_128_concat"
            ),
            "AlphaValues": build_storage_key("SubtensorModule", "AlphaValues", raw_netuid, hasher="identity"),
        }

        ordered_names = list(keys.keys())
        raw_values = self.call_batch([("state_getStorage", [keys[name]]) for name in ordered_names])
        decoded = dict(zip(ordered_names, raw_values))

        # Auto-fallback to Blake2b-128Concat if a custom/older Subtensor node uses it for SubnetTAO
        if decoded["SubnetTAO"] is None and decoded["SubnetAlphaIn"] is None:
            fallback_keys = {
                name: build_storage_key("SubtensorModule", name, raw_netuid, hasher="blake2_128_concat")
                for name in ("SubnetTAO", "SubnetAlphaIn", "SubnetAlphaOut")
            }
            fb_vals = self.call_batch(
                [("state_getStorage", [fallback_keys[n]]) for n in ("SubnetTAO", "SubnetAlphaIn", "SubnetAlphaOut")]
            )
            for name, val in zip(("SubnetTAO", "SubnetAlphaIn", "SubnetAlphaOut"), fb_vals):
                if val is not None:
                    decoded[name] = val
                    keys[name] = fallback_keys[name]

        tao_in_rao = decode_u64(decoded["SubnetTAO"]) or 0
        alpha_in_rao = decode_u64(decoded["SubnetAlphaIn"]) or 0
        alpha_out_rao = decode_u64(decoded["SubnetAlphaOut"]) or 0

        tao_in = rao_to_tao(tao_in_rao)
        alpha_in = rao_to_tao(alpha_in_rao)
        alpha_out = rao_to_tao(alpha_out_rao)

        spot_price = (tao_in / alpha_in) if alpha_in > 0.0 else 0.0
        moving_price = decode_i96f32(decoded["SubnetMovingPrice"])
        spread_pct: Optional[float] = None
        if moving_price is not None and moving_price > 0.0 and spot_price > 0.0:
            spread_pct = ((spot_price - moving_price) / moving_price) * 100.0

        max_w_u16 = decode_u16(decoded["MaxWeightsLimit"])
        kappa_u16 = decode_u16(decoded["Kappa"])
        alpha_pair = decode_u16_pair(decoded["AlphaValues"])

        total_alpha = alpha_in + alpha_out
        return SubnetOnChainState(
            netuid=netuid,
            tao_in_rao=tao_in_rao,
            tao_in=tao_in,
            alpha_in_rao=alpha_in_rao,
            alpha_in=alpha_in,
            alpha_out_rao=alpha_out_rao,
            alpha_out=alpha_out,
            spot_price=spot_price,
            moving_price=moving_price,
            moving_price_spread_pct=spread_pct,
            pool_k=tao_in * alpha_in,
            total_alpha=total_alpha,
            market_cap_tao=total_alpha * spot_price,
            tempo=decode_u16(decoded["Tempo"]),
            subnetwork_n=decode_u16(decoded["SubnetworkN"]),
            subnet_mechanism=decode_u16(decoded["SubnetMechanism"]),
            min_allowed_weights=decode_u16(decoded["MinAllowedWeights"]),
            max_weights_limit_u16=max_w_u16,
            max_weights_limit=(max_w_u16 / U16_MAX) if max_w_u16 is not None else None,
            kappa_u16=kappa_u16,
            kappa=(kappa_u16 / U16_MAX) if kappa_u16 is not None else None,
            commit_reveal_enabled=decode_bool(decoded["CommitRevealWeightsEnabled"]),
            liquid_alpha_enabled=decode_bool(decoded["LiquidAlphaOn"]),
            alpha_low=(alpha_pair[0] / U16_MAX) if alpha_pair is not None else None,
            alpha_high=(alpha_pair[1] / U16_MAX) if alpha_pair is not None else None,
            storage_keys=keys,
        )

    def get_full_snapshot(self, netuid: int = 1) -> Dict[str, Any]:
        """Fetch both network overview and subnet on-chain state."""
        overview = self.get_network_overview()
        subnet = self.get_subnet_state(netuid)
        return {
            "network": overview.to_dict(),
            "subnet": subnet.to_dict(),
        }
