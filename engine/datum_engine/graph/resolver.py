from __future__ import annotations

import re

from datum_engine.extractors import infer_member_type, normalize_member_id
from datum_engine.schemas import CanonicalMember, MemberAssertion, MemberType


def _natural_member_key(member_id: str) -> list[int | str]:
    return [int(tok) if tok.isdigit() else tok for tok in re.split(r"(\d+)", member_id)]


def resolve_members(
    assertions: list[MemberAssertion],
    alias_overrides: dict[str, str] | None = None,
) -> dict[str, CanonicalMember]:
    """Cluster member assertions across documents into CanonicalMember nodes."""
    overrides = {normalize_member_id(k): normalize_member_id(v) for k, v in (alias_overrides or {}).items()}
    members: dict[str, CanonicalMember] = {}

    for assertion in assertions:
        base_id = normalize_member_id(assertion.raw_member_label)
        canonical_id = overrides.get(base_id, base_id)

        if canonical_id not in members:
            mtype = assertion.inferred_type
            if mtype == MemberType.UNKNOWN:
                mtype = infer_member_type(canonical_id)
            members[canonical_id] = CanonicalMember(
                member_id=canonical_id,
                aliases=[],
                member_type=mtype,
                storey=assertion.storey,
                grid_ref=assertion.grid_ref,
                assertions=[],
            )

        member = members[canonical_id]
        member.assertions.append(assertion)

        if assertion.raw_member_label != canonical_id and assertion.raw_member_label not in member.aliases:
            member.aliases.append(assertion.raw_member_label)
        if member.member_type == MemberType.UNKNOWN and assertion.inferred_type != MemberType.UNKNOWN:
            member.member_type = assertion.inferred_type
        if member.storey is None and assertion.storey is not None:
            member.storey = assertion.storey
        if member.grid_ref is None and assertion.grid_ref is not None:
            member.grid_ref = assertion.grid_ref

    return dict(sorted(members.items(), key=lambda kv: _natural_member_key(kv[0])))


def merge_members(
    members: dict[str, CanonicalMember],
    source_id: str,
    target_id: str,
) -> dict[str, CanonicalMember]:
    """Merge source_id member into target_id member (manual UI alias resolution)."""
    src_key = normalize_member_id(source_id)
    tgt_key = normalize_member_id(target_id)
    if src_key == tgt_key or src_key not in members or tgt_key not in members:
        return members

    updated = dict(members)
    src = updated.pop(src_key)
    tgt = updated[tgt_key].model_copy(deep=True)
    tgt.assertions.extend(src.assertions)
    for alias in [src.member_id, *src.aliases]:
        if alias != tgt.member_id and alias not in tgt.aliases:
            tgt.aliases.append(alias)
    if tgt.storey is None and src.storey is not None:
        tgt.storey = src.storey
    if tgt.grid_ref is None and src.grid_ref is not None:
        tgt.grid_ref = src.grid_ref
    updated[tgt_key] = tgt
    return updated


def split_assertion(
    members: dict[str, CanonicalMember],
    member_id: str,
    assertion_id: str,
    new_member_id: str,
) -> dict[str, CanonicalMember]:
    """Detach a single assertion from member_id into a new or existing canonical member."""
    src_key = normalize_member_id(member_id)
    new_key = normalize_member_id(new_member_id)
    if src_key not in members or src_key == new_key:
        return members

    updated = dict(members)
    src = updated[src_key].model_copy(deep=True)
    target_assertion = None
    remaining: list[MemberAssertion] = []
    for a in src.assertions:
        if a.assertion_id == assertion_id and target_assertion is None:
            target_assertion = a
        else:
            remaining.append(a)

    if target_assertion is None:
        return members

    if remaining:
        src.assertions = remaining
        updated[src_key] = src
    else:
        updated.pop(src_key)

    if new_key in updated:
        dest = updated[new_key].model_copy(deep=True)
        dest.assertions.append(target_assertion)
        updated[new_key] = dest
    else:
        updated[new_key] = CanonicalMember(
            member_id=new_key,
            aliases=[target_assertion.raw_member_label] if target_assertion.raw_member_label != new_key else [],
            member_type=target_assertion.inferred_type if target_assertion.inferred_type != MemberType.UNKNOWN else infer_member_type(new_key),
            storey=target_assertion.storey,
            grid_ref=target_assertion.grid_ref,
            assertions=[target_assertion],
        )
    return dict(sorted(updated.items()))
