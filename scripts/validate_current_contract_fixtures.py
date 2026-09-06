#!/usr/bin/env python3
"""Validate synthetic frontend fixtures against the actual backend worktree."""

from __future__ import annotations

import argparse
from copy import deepcopy
import json
import os
from pathlib import Path
import re
import subprocess
import sys


# This is the reviewed, committed backend basis for the active cross-repository
# contract and fixture validation gate.
EXPECTED_BACKEND_BASIS_COMMIT = "2bdd3bc725cfa4367fed5668d3c0a4bcdb7428c7"
EXPECTED_FIXTURES = (
    "corporate.json",
    "identity.json",
    "mixed.json",
    "other.json",
)
UNTYPED_METADATA_FIXTURE = Path("tests/fixtures/public_contract/untyped_metadata.json")
UBO_METADATA_FIXTURE = Path(
    "tests/fixtures/public_contract/other_ubo_metadata_only.json"
)
MINIMAL_CURRENT_FIXTURES = (
    Path("tests/fixtures/public_contract/minimal_current_identity.json"),
    Path("tests/fixtures/public_contract/minimal_current_other.json"),
)
MINIMAL_CORPORATE_DOSSIER_FIXTURE = Path(
    "tests/fixtures/public_contract/minimal_current_corporate_dossier.json"
)
UNTYPED_EMPTY_PROJECTION_FIXTURE = Path(
    "tests/fixtures/public_contract/untyped_empty_projection_metadata.json"
)
CURRENT_MANUAL_REGISTRY_REQUEST_FIXTURE = Path(
    "tests/fixtures/registry_contract/current_manual_request.json"
)
CURRENT_MANUAL_REGISTRY_RESPONSE_FIXTURE = Path(
    "tests/fixtures/current_contract/corporate.json"
)
INLINE_RESULT_PATTERN = re.compile(
    r"const PYDANTIC_VALID_CURRENT_RESULT_JSON = String\.raw`(?P<payload>.*?)`;",
    re.DOTALL,
)


def _git(backend: Path, *args: str) -> str:
    completed = subprocess.run(
        ("git", "-C", str(backend), *args),
        check=True,
        capture_output=True,
        text=True,
    )
    return completed.stdout.strip()


def _require(condition: bool, message: str) -> None:
    if not condition:
        raise RuntimeError(message)


def _read_inline_edge_result(frontend: Path) -> tuple[Path, object]:
    """Read the exact JSON bytes consumed by the Deno job-contract test."""

    source = frontend / "supabase" / "functions" / "_shared" / "job_contract_test.ts"
    matches = tuple(INLINE_RESULT_PATTERN.finditer(source.read_text(encoding="utf-8")))
    _require(len(matches) == 1, "expected exactly one inline Current result JSON block")
    return source, json.loads(matches[0].group("payload"))


def _verify_fixture_coverage(result: object) -> None:
    """Keep the fixtures substantive after the backend contract accepts them."""

    result_type = result.document_result_type
    _require(result.degraded is not None, "structured degraded object is required")
    _require(result.routing is not None, "routing metadata is required")

    if result_type == "corporate":
        corporate = result.corporate_result
        _require(corporate is not None, "corporate_result is required")
        _require(bool(corporate.targets), "corporate targets are required")
        _require(bool(corporate.documents), "corporate documents are required")
        _require(corporate.dossier is not None, "corporate dossier is required")
        _require(corporate.quality.scope == "dossier", "dossier quality scope is required")
        _require(corporate.registry_check is not None, "registry_check is required")
        _require(
            corporate.registry_check.source_snapshot is not None
            and bool(corporate.registry_check.contradictions)
            and corporate.registry_check.scope_binding_status == "server_bound",
            "structured registry provenance and scope binding are required",
        )
        _require(
            result.entities == corporate.entities
            and result.relationships == corporate.relationships
            and result.targets == corporate.targets
            and result.documents == corporate.documents
            and result.dossier == corporate.dossier
            and result.registry_check == corporate.registry_check,
            "corporate root mirrors are required",
        )
        by_type = {relationship.type: relationship for relationship in corporate.relationships}
        _require(
            {"owns", "shareholder_of"}.issubset(by_type),
            "owns and shareholder_of edges are required",
        )
        owns = by_type["owns"]
        shareholder = by_type["shareholder_of"]
        _require(
            owns.id != shareholder.id
            and owns.from_entity_id == shareholder.from_entity_id
            and owns.to_entity_id == shareholder.to_entity_id,
            "owns and shareholder_of must be distinct edges with identical endpoints",
        )
        _require(
            shareholder.ownership_percent is None
            and shareholder.amount is None
            and shareholder.paid_amount is None
            and shareholder.currency is None
            and shareholder.amount_kind is None,
            "shareholder_of role edge must not duplicate economic substance",
        )
        scoped_facts = [
            *corporate.entities,
            *corporate.relationships,
            *corporate.targets[0].entities,
            *corporate.targets[0].relationships,
        ]
        _require(
            all(fact.scope and fact.evidence_references for fact in scoped_facts),
            "corporate facts require scope and provenance references",
        )
    elif result_type == "identity":
        identity = result.identity_result
        _require(
            identity is not None and bool(identity.holders) and bool(identity.documents),
            "identity holder and document are required",
        )
        _require(
            result.processing_errors is not None
            and len(result.processing_errors) == 1
            and result.processing_errors[0].model == "gpt-5.2"
            and result.processing_errors[0].stage is None
            and result.processing_errors[0].source_document_id is None,
            "nullable processing-error fields and the pinned public model are required",
        )
    elif result_type == "other":
        other = result.other_result
        _require(
            other is not None
            and bool(other.entities)
            and bool(other.relationships)
            and other.graph.target_entity_id is not None,
            "other result must remain graph-shaped",
        )
        _require(
            all(fact.scope and fact.evidence_references for fact in [*other.entities, *other.relationships]),
            "other facts require scope and provenance references",
        )
        _require(
            bool(other.ubo_analysis.unresolved_ambiguities)
            and bool(other.ubo_analysis.ambiguous_entities)
            and bool(other.ubo_analysis.ambiguous_edges)
            and bool(other.ubo_analysis.unresolved_percentages)
            and bool(other.ubo_analysis.unresolved_directions)
            and bool(other.ubo_analysis.unsupported_regions)
            and bool(other.ubo_analysis.weak_evidence_flags)
            and bool(other.ubo_analysis.ambiguity_details),
            "other UBO ambiguity fields are required",
        )
    elif result_type == "mixed":
        _require(
            result.identity_result is not None and result.other_result is not None,
            "mixed fixture requires identity and other components",
        )
        _require(
            result.graph is not None
            and result.graph.target_entity_id is None
            and not result.graph.target_candidates,
            "mixed root graph must stay target-free",
        )
    else:
        raise RuntimeError("unexpected result variant")


def main() -> int:
    frontend = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--backend",
        type=Path,
        default=frontend.parent / "kyclarity-backend",
        help="read-only backend checkout containing api.response_schemas",
    )
    args = parser.parse_args()
    backend = args.backend.resolve()

    commit = _git(backend, "rev-parse", "HEAD")
    if commit != EXPECTED_BACKEND_BASIS_COMMIT:
        print(
            "BACKEND BASIS COMMIT MISMATCH: expected "
            f"{EXPECTED_BACKEND_BASIS_COMMIT}, got {commit}",
            file=sys.stderr,
        )
        return 2

    initial_status = _git(backend, "status", "--porcelain")
    worktree_label = "uncommitted-review-candidate" if initial_status else "clean-basis"

    fixture_dir = frontend / "tests" / "fixtures" / "current_contract"
    fixtures = sorted(fixture_dir.glob("*.json"), key=lambda path: path.name)
    actual_names = tuple(path.name for path in fixtures)
    if actual_names != EXPECTED_FIXTURES:
        print(
            f"FIXTURE SET MISMATCH: expected {EXPECTED_FIXTURES}, got {actual_names}",
            file=sys.stderr,
        )
        return 2

    # Backend imports must remain read-only. This blocks __pycache__ creation in
    # the backend checkout while using the real class at the pinned commit.
    os.environ["PYTHONDONTWRITEBYTECODE"] = "1"
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(backend))

    from api.response_schemas import (
        ExtractionResultContract,
        JobStatusResponse,
        _has_meaningful_content,
    )
    from services.registry.schemas import RegistryCheckRequest, RegistryCheckResult
    from services.registry.firmenakte_client import (
        FirmenakteInputError,
        normalize_firmenakte_lookup_fnr,
    )

    contract_path = Path(sys.modules[ExtractionResultContract.__module__].__file__).resolve()
    if not contract_path.is_relative_to(backend):
        print("CONTRACT IMPORT DID NOT RESOLVE FROM THE BACKEND WORKTREE", file=sys.stderr)
        return 2

    inline_source, inline_result = _read_inline_edge_result(frontend)
    try:
        inline_job = JobStatusResponse.model_validate(
            {
                "job_id": "synthetic-edge-contract-job",
                "request_id": "synthetic-edge-contract-request",
                "status": "completed",
                "created_at": "2026-09-04T00:00:00Z",
                "updated_at": "2026-09-04T00:00:01Z",
                "files": ["synthetic.txt"],
                "retry_count": 0,
                "result": inline_result,
            }
        )
    except Exception as exc:  # Do not print payloads or raw validation errors.
        print(
            f"INVALID {inline_source.relative_to(frontend)} inline Current result: "
            f"{type(exc).__name__}",
            file=sys.stderr,
        )
        return 1
    _require(inline_job.result is not None, "completed inline job result is required")
    print(
        f"VALID {inline_source.relative_to(frontend)} inline Current result "
        f"via JobStatusResponse document_result_type="
        f"{inline_job.result.document_result_type}"
    )

    registry_request_path = frontend / CURRENT_MANUAL_REGISTRY_REQUEST_FIXTURE
    registry_response_path = frontend / CURRENT_MANUAL_REGISTRY_RESPONSE_FIXTURE
    try:
        registry_request = RegistryCheckRequest.model_validate_json(
            registry_request_path.read_text(encoding="utf-8")
        )
        _require(
            normalize_firmenakte_lookup_fnr(
                registry_request.lookup_registration_number or ""
            ) == registry_request.lookup_registration_number
            and normalize_firmenakte_lookup_fnr("0000000001a") == "1a"
            and normalize_firmenakte_lookup_fnr("FN 00619122 Z") == "619122z",
            "manual registry lookup normalization diverged",
        )
        try:
            normalize_firmenakte_lookup_fnr("000a")
        except FirmenakteInputError:
            pass
        else:
            raise RuntimeError("all-zero registry lookup unexpectedly accepted")
        registry_envelope = json.loads(registry_response_path.read_text(encoding="utf-8"))
        registry_response = RegistryCheckResult.model_validate(
            registry_envelope["registry_check"]
        )
        _require(
            registry_response.requested_target_entity_id
            == registry_request.requested_target_entity_id
            and registry_response.requested_source_document_id
            == registry_request.requested_source_document_id,
            "manual registry response must echo the exact request scope",
        )
        _require(
            registry_response.automatic_verification_attempted
            == (registry_response.provider_request_count > 0),
            "manual registry response attempt/count invariant failed",
        )

        # Positive variants exercised by the shared browser/Edge parser are
        # first proven against the real pinned Pydantic model. The frontend
        # boundary receives model_dump(mode="json") output, so permissive raw
        # datetime spellings must have been canonicalized before the wire.
        registry_payload = registry_envelope["registry_check"]
        fact_variant = deepcopy(registry_payload)
        fact_variant["extracted_facts"] = {}
        fact_variant["registry_observations"] = {
            "company_name": "Synthetic Target Company"
        }
        fact_variant["resolved_verified_facts"] = {
            "registration_number": None
        }
        fact_materialized = RegistryCheckResult.model_validate(fact_variant).model_dump(
            mode="json"
        )
        _require(
            fact_materialized["extracted_facts"] == {}
            and fact_materialized["registry_observations"]
            == {"company_name": "Synthetic Target Company"}
            and fact_materialized["resolved_verified_facts"] == {},
            "Pydantic CompanyFactLayer materialization diverged",
        )

        datetime_cases = {
            "2026-01-02T03:04:05Z": "2026-01-02T03:04:05Z",
            "2026-01-02T04:34:05+01:30": "2026-01-02T04:34:05+01:30",
            "2026-01-02T03:04:05": "2026-01-02T03:04:05",
            "2026-01-02T03:04:05.1Z": "2026-01-02T03:04:05.100000Z",
            "2026-01-02": "2026-01-02T00:00:00",
        }
        for raw_datetime, expected_wire_datetime in datetime_cases.items():
            datetime_variant = deepcopy(registry_payload)
            datetime_variant["source_snapshot"]["retrieved_at"] = raw_datetime
            materialized = RegistryCheckResult.model_validate(
                datetime_variant
            ).model_dump(mode="json")
            _require(
                materialized["source_snapshot"]["retrieved_at"]
                == expected_wire_datetime,
                "Pydantic datetime materialization diverged",
            )

        invalid_datetime_variant = deepcopy(registry_payload)
        invalid_datetime_variant["source_snapshot"]["retrieved_at"] = (
            "2026-02-30T03:04:05Z"
        )
        try:
            RegistryCheckResult.model_validate(invalid_datetime_variant)
        except Exception:
            pass
        else:
            raise RuntimeError("Pydantic accepted an impossible registry datetime")

        # These exact scope variants are consumed by the active-selector
        # regressions. Validate them here first so a frontend-only fixture can
        # never define what counts as a valid Current response.
        selector_scope_cases = (
            ("synthetic-wrong-target", "document-synthetic-corporate-1"),
            ("corporate-company-synthetic-target-1", None),
            ("corporate-company-synthetic-target-1", "synthetic-doc-b"),
            ("synthetic-target-a", "synthetic-doc-a"),
            ("synthetic-target-b", "synthetic-doc-b"),
        )
        for target_scope, document_scope in selector_scope_cases:
            scope_variant = deepcopy(registry_payload)
            scope_variant["target_entity_id"] = target_scope
            scope_variant["requested_target_entity_id"] = target_scope
            scope_variant["source_document_id"] = document_scope
            scope_variant["requested_source_document_id"] = document_scope
            scope_variant["scope_binding_status"] = "server_bound"
            materialized_scope = RegistryCheckResult.model_validate(
                scope_variant
            ).model_dump(mode="json")
            _require(
                materialized_scope["target_entity_id"] == target_scope
                and materialized_scope["source_document_id"] == document_scope
                and materialized_scope["scope_binding_status"] == "server_bound",
                "Pydantic selector scope variant diverged",
            )
    except Exception as exc:  # Do not print payloads or raw validation errors.
        print(
            f"INVALID manual registry request/response fixtures: {type(exc).__name__}",
            file=sys.stderr,
        )
        return 1
    print(
        f"VALID {CURRENT_MANUAL_REGISTRY_REQUEST_FIXTURE} + "
        f"{CURRENT_MANUAL_REGISTRY_RESPONSE_FIXTURE}#registry_check "
        "via RegistryCheckRequest/RegistryCheckResult scoped_roundtrip=true "
        "fact_layers=empty+partial datetime_materialization=verified "
        "lookup_normalization=verified selector_scope_variants=5"
    )

    for fixture in fixtures:
        relative = fixture.relative_to(frontend)
        try:
            validated = ExtractionResultContract.model_validate_json(
                fixture.read_text(encoding="utf-8")
            )
            _verify_fixture_coverage(validated)
        except Exception as exc:  # Do not print payloads or raw validation errors.
            print(f"INVALID {relative}: {type(exc).__name__}", file=sys.stderr)
            return 1
        print(f"VALID {relative} document_result_type={validated.document_result_type}")

    untyped_fixture = frontend / UNTYPED_METADATA_FIXTURE
    try:
        untyped = ExtractionResultContract.model_validate_json(
            untyped_fixture.read_text(encoding="utf-8")
        )
        _require(untyped.document_result_type is None, "untyped fixture must not gain a result type")
        _require(untyped.routing is not None, "untyped fixture requires routing metadata")
        _require(untyped.partial is True, "untyped fixture requires partial=true")
        _require(bool(untyped.processing_errors), "untyped fixture requires a safe processing error")
        _require(untyped.degraded is not None, "untyped fixture requires structured degraded metadata")
    except Exception as exc:  # Do not print payloads or raw validation errors.
        print(f"INVALID {UNTYPED_METADATA_FIXTURE}: {type(exc).__name__}", file=sys.stderr)
        return 1
    print(
        f"VALID {UNTYPED_METADATA_FIXTURE} "
        "document_result_type=None metadata_only=true"
    )

    ubo_metadata_fixture = frontend / UBO_METADATA_FIXTURE
    try:
        ubo_metadata = ExtractionResultContract.model_validate_json(
            ubo_metadata_fixture.read_text(encoding="utf-8")
        )
        _require(
            ubo_metadata.document_result_type == "other"
            and ubo_metadata.other_result is not None,
            "UBO metadata fixture must remain a typed Other result",
        )
        ubo = ubo_metadata.other_result.ubo_analysis
        _require(
            bool(ubo.target_entity)
            and bool(ubo.target_entity_id)
            and bool(ubo.methodology_version),
            "UBO metadata fixture requires all three public metadata fields",
        )
        _require(
            not any(
                (
                    ubo.ubo_list,
                    ubo.ownership_ubos,
                    ubo.foundation_ubos,
                    ubo.control_ubos,
                    ubo.fallback_ubos,
                    ubo.chains,
                    ubo.notes,
                    ubo.unresolved_ambiguities,
                    ubo.ambiguous_entities,
                    ubo.ambiguous_edges,
                    ubo.unresolved_percentages,
                    ubo.unresolved_directions,
                    ubo.unsupported_regions,
                    ubo.weak_evidence_flags,
                    ubo.ambiguity_details,
                )
            ),
            "UBO metadata fixture must not rely on list content",
        )
    except Exception as exc:  # Do not print payloads or raw validation errors.
        print(f"INVALID {UBO_METADATA_FIXTURE}: {type(exc).__name__}", file=sys.stderr)
        return 1
    print(
        f"VALID {UBO_METADATA_FIXTURE} document_result_type=other "
        "ubo_metadata_only=true"
    )

    expected_minimal_types = ("identity", "other")
    for fixture_path, expected_type in zip(
        MINIMAL_CURRENT_FIXTURES,
        expected_minimal_types,
        strict=True,
    ):
        try:
            minimal = ExtractionResultContract.model_validate_json(
                (frontend / fixture_path).read_text(encoding="utf-8")
            )
            _require(
                minimal.document_result_type == expected_type,
                "minimal Current fixture changed result type",
            )
        except Exception as exc:  # Do not print payloads or raw validation errors.
            print(f"INVALID {fixture_path}: {type(exc).__name__}", file=sys.stderr)
            return 1
        print(
            f"VALID {fixture_path} document_result_type={expected_type} "
            "minimal_current=true"
        )

    minimal_corporate_path = frontend / MINIMAL_CORPORATE_DOSSIER_FIXTURE
    try:
        minimal_corporate = ExtractionResultContract.model_validate_json(
            minimal_corporate_path.read_text(encoding="utf-8")
        )
        _require(
            minimal_corporate.document_result_type == "corporate"
            and minimal_corporate.corporate_result is not None
            and minimal_corporate.corporate_result.dossier is not None,
            "minimal Corporate dossier fixture must remain a typed result",
        )
        _require(
            minimal_corporate.corporate_result.dossier.scope == "all_documents",
            "Pydantic must materialize the Corporate dossier scope",
        )
        _require(
            _has_meaningful_content(minimal_corporate.corporate_result),
            "materialized Corporate dossier component must be substantive",
        )
        _require(
            not _has_meaningful_content(minimal_corporate.identity_result)
            and not _has_meaningful_content(minimal_corporate.other_result),
            "empty identity/other sibling stubs must remain non-substantive",
        )
    except Exception as exc:  # Do not print payloads or raw validation errors.
        print(
            f"INVALID {MINIMAL_CORPORATE_DOSSIER_FIXTURE}: {type(exc).__name__}",
            file=sys.stderr,
        )
        return 1
    print(
        f"VALID {MINIMAL_CORPORATE_DOSSIER_FIXTURE} "
        "document_result_type=corporate materialized_dossier_scope=all_documents "
        "substantive_components=corporate"
    )

    empty_projection_fixture = frontend / UNTYPED_EMPTY_PROJECTION_FIXTURE
    try:
        empty_projection = ExtractionResultContract.model_validate_json(
            empty_projection_fixture.read_text(encoding="utf-8")
        )
        _require(
            empty_projection.document_result_type is None,
            "empty projection fixture must remain untyped",
        )
        _require(
            empty_projection.processing_errors is not None
            and len(empty_projection.processing_errors) == 1
            and empty_projection.processing_errors[0].stage == "pipeline",
            "Current processing-error metadata must survive backend validation",
        )
        _require(
            empty_projection.graph is not None
            and "graph_type" in empty_projection.graph.model_fields_set,
            "explicit graph metadata must survive backend validation",
        )
        _require(
            empty_projection.quality is not None
            and "confidence_dimensions" in empty_projection.quality.model_fields_set,
            "explicit quality metadata must survive backend validation",
        )
        _require(
            empty_projection.ubo_analysis is not None
            and "ambiguous_entities" in empty_projection.ubo_analysis.model_fields_set,
            "explicit UBO metadata must survive backend validation",
        )
    except Exception as exc:  # Do not print payloads or raw validation errors.
        print(
            f"INVALID {UNTYPED_EMPTY_PROJECTION_FIXTURE}: {type(exc).__name__}",
            file=sys.stderr,
        )
        return 1
    print(
        f"VALID {UNTYPED_EMPTY_PROJECTION_FIXTURE} "
        "document_result_type=None explicit_empty_projection_metadata=true"
    )

    final_status = _git(backend, "status", "--porcelain")
    if final_status != initial_status:
        print("BACKEND WORKTREE CHANGED DURING VALIDATION", file=sys.stderr)
        return 2

    print(
        f"VALIDATED {len(fixtures)} TYPED CURRENT FIXTURES, 6 FOCUSED PUBLIC FIXTURES, "
        f"AND 1 INLINE JOB RESULT "
        f"AGAINST BACKEND WORKTREE BASIS {commit} ({worktree_label})"
    )
    print("BACKEND WORKTREE REMAINED BYTE-STATUS-STABLE DURING VALIDATION")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
