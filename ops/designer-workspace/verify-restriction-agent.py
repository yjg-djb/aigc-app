"""Offline behavioral proof using synthetic local responses, never a real provider.

The parent inventory verifier loads this file with runpy and calls verify(/app).
Only installed runtime dependencies are used; no pytest, Git, runtime startup,
credential reads, database writes or real network connections are needed.
"""
import asyncio
import json
import struct
import sys
import zlib
from contextlib import ExitStack, contextmanager
from hashlib import sha256
from pathlib import Path
from types import ModuleType
from unittest.mock import patch
from uuid import uuid4

SOURCE = '5ca861241885e376ac192a7c23bd1f51d44963b3'
DTO_HASHES = {
    'image_generation': '0b69c50f7f988588130ea7fbc72a51d7ef29509d911b3b55c2a8a21873aafc6a',
    'presentation': 'bea45f7ac107d164f15f3df660ff5b77271109b67f767c239102b5bd7cca7d87',
}


def require(ok, code):
    if ok is not True:
        raise ValueError(code)


@contextmanager
def no_network():
    def refused(*args, **kwargs):
        raise RuntimeError('OFFLINE_VERIFIER_NETWORK_REFUSED')
    with ExitStack() as stack:
        for name in ('socket.create_connection', 'socket.getaddrinfo',
                     'socket.socket.connect', 'socket.socket.connect_ex'):
            stack.enter_context(patch(name, side_effect=refused))
        yield


@contextmanager
def previous_schemas(root):
    modules = {}
    try:
        for name, digest in DTO_HASHES.items():
            source = root / 'quality-dto-baseline' / (name + '.py.txt')
            require(source.is_file() and not source.is_symlink(), 'QUALITY_DTO_FILE_REQUIRED')
            require(0 < source.stat().st_size < 32768, 'QUALITY_DTO_SIZE')
            text = source.read_text(encoding='utf-8')
            require(sha256(text.encode('utf-8')).hexdigest() == digest, 'QUALITY_DTO_DIGEST')
            module = ModuleType('_offline_quality_dto_' + name)
            require(module.__name__ not in sys.modules, 'QUALITY_DTO_MODULE_COLLISION')
            modules[name] = module
            sys.modules[module.__name__] = module
            exec(compile(text, str(source), 'exec'), module.__dict__)  # noqa: S102 - pinned owned DTO snapshot
        require('model_passed' not in modules['image_generation'].VisualDesignReview.model_fields
                and 'model_passed' not in modules['presentation'].PresentationAssetReview.model_fields,
                'QUALITY_DTO_BASELINE')
        yield modules
    finally:
        for module in modules.values():
            sys.modules.pop(module.__name__, None)


def evidence():
    return {
        'reviewed': True, 'passed': False, 'score': 0.35, 'aesthetic_coherence': 0.2,
        'core_intent_preserved': True, 'product_structure_valid': True,
        'hard_constraints_satisfied': True, 'concept_translation_valid': True,
        'manufacturing_plausible': True, 'literal_resemblance_score': 0,
        'semantic_evidence_visible': True, 'creative_mechanism_visible': True,
        'interaction_states_valid': True, 'product_native_integration_score': 0.98,
        'novelty_coherence_score': 0.2, 'user_intent_score': 0.98, 'category_fit_score': 0.98,
        'presentation_intent_satisfied': True, 'scene_compliance_score': 0.98,
        'product_fidelity_score': 0.98, 'same_person': True,
        'person_reference_sufficient': True, 'person_count': 1,
        'person_consistency_score': 0.98, 'missing_requirements': [], 'violations': [],
        'recommendations': ['optional softer studio lighting'],
        'rationale': 'All requested details are correct; optional polish is possible.',
    }


def local_png():
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 2, 2, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress((b'\0' + b'\x66\x77\x88' * 2) * 2))
            + chunk(b'IEND', b''))


async def behavior_checks(old):
    import httpx
    from app.agents.base import AgentExecutionError
    from app.agents.context import AgentContext
    from app.agents.creative import CreativeAgent
    from app.agents.image import ImageAgent
    from app.agents.presentation import PresentationAgent, PresentationQualityError
    from app.agents.validation import DesignValidationAgent
    from app.image_generation.capture import ImageAssetCapture
    from app.models.gateway import ModelGateway
    from app.models.providers.base import ModelProvider
    from app.models.types import ModelCapability, ModelRequest, ModelResponse
    from app.schemas.creative import CreativeAgentOutput
    from app.schemas.image_generation import ImageAgentOutput
    from app.schemas.presentation import PresentationAgentOutput
    from app.schemas.validation import DesignValidationReport
    from app.workflows.creative_workflow import (
        ProductionWorkflowError,
        ensure_image_output_deliverable,
    )

    class LocalFixtureProvider(ModelProvider):
        """Explicit local contract fixture, never registered in a production runtime."""
        def __init__(self, raw):
            self.raw = raw
            self.images = []
            self.reviews = []
        @property
        def provider_id(self):
            return 'offline-quality-fixture'
        @property
        def capabilities(self):
            return frozenset({ModelCapability.IMAGE, ModelCapability.VISION})
        async def generate(self, request: ModelRequest) -> ModelResponse:
            if request.capability == ModelCapability.IMAGE:
                self.images.append(request)
                output = {'images': [{'url': 'https://assets.example/candidate.png',
                                      'width': 1024, 'height': 1024}]}
            else:
                require(request.capability == ModelCapability.VISION, 'UNEXPECTED_FIXTURE_CAPABILITY')
                self.reviews.append(request)
                output = self.raw
            return ModelResponse(provider=self.provider_id, model='local-fixture',
                                 capability=request.capability, output=output)

    def gateway(raw):
        provider = LocalFixtureProvider(raw)
        value = ModelGateway()
        value.register(provider)
        for capability in provider.capabilities:
            value.route(capability, provider.provider_id)
        return value, provider

    def context(category, data):
        return AgentContext(task_id=uuid4(), user_id=uuid4(), project_id=uuid4(),
                            category=category, input=data)

    creative = CreativeAgentOutput.model_validate((await CreativeAgent(ModelGateway()).execute(
        context('creative', {'text': '设计银色戒指，刻字 A&B', 'product_type': '戒指'})
    )).output)

    async def image(raw):
        model_gateway, provider = gateway(raw)
        result = await ImageAgent(model_gateway).execute(context('image_generation', {
            'design_brief': creative.design_brief.model_dump(mode='json'), 'max_auto_refine': 1}))
        return ImageAgentOutput.model_validate(result.output), provider

    async def display(raw, person=False):
        model_gateway, provider = gateway(raw)
        capture = ImageAssetCapture(['https://assets.example'], transport=httpx.MockTransport(
            lambda request: httpx.Response(200, content=local_png(), headers={'content-type': 'image/png'})))
        task = context('presentation', {
            'design_asset': {'url': 'https://assets.example/source.png',
                             'description': 'silver ring with A&B engraving'},
            'options': {'auto_select_outputs': False, 'generate_model_display': person,
                        'generate_scene': not person, 'generate_poster': False, 'max_auto_refine': 1,
                        **({'model_reference_url': 'https://assets.example/person.png'} if person else {})}})
        try:
            result = await PresentationAgent(model_gateway, reference_capture=capture).execute(task)
            return PresentationAgentOutput.model_validate(result.output), None, provider
        except AgentExecutionError as error:
            require(isinstance(error.__cause__, PresentationQualityError), 'UNEXPECTED_PRESENTATION_FAILURE')
            return None, error.__cause__, provider

    count = 0
    output, provider = await image(evidence())
    require(output.visual_review.passed and output.visual_review.score == 0.35
            and output.visual_review.aesthetic_coherence == 0.2
            and len(provider.images) == len(provider.reviews) == 1, 'QUALITY_CREATIVE_ADVISORY')
    require(output.visual_review.rationale.endswith('[delivery_policy_audit: raw_model_passed=false]'),
            'QUALITY_RAW_VERDICT_AUDIT')
    ensure_image_output_deliverable(output)
    previous = old['image_generation'].ImageAgentOutput.model_validate(output.model_dump(mode='json'))
    require(previous.visual_review.score == 0.35 and previous.visual_review.passed, 'QUALITY_CREATIVE_LEGACY_DTO')
    task = context('creative_production', {})
    task.intermediate_results = {'creative_agent': creative.model_dump(mode='json'),
                                 'image_agent': output.model_dump(mode='json')}
    validation = DesignValidationReport.model_validate(
        (await DesignValidationAgent(ModelGateway()).execute(task)).output)
    require(validation.passed and not validation.blockers and len(validation.warnings) == 2,
            'QUALITY_WORKFLOW_ADVISORY')
    count += 1
    for person in (False, True):
        output, failure, provider = await display(evidence(), person)
        require(failure is None and output.reviews[0].passed and output.reviews[0].score == 0.35
                and output.reviews[0].aesthetic_coherence == 0.2
                and len(provider.images) == len(provider.reviews) == 1, 'QUALITY_PRESENTATION_ADVISORY')
        previous = old['presentation'].PresentationAgentOutput.model_validate(output.model_dump(mode='json'))
        require(previous.reviews[0].score == 0.35 and previous.reviews[0].passed, 'QUALITY_PRESENTATION_LEGACY_DTO')
        require(output.reviews[0].rationale.endswith('[delivery_policy_audit: raw_model_passed=false]'),
                'QUALITY_PRESENTATION_VERDICT_AUDIT')
        count += 1

    for fault in ({'core_intent_preserved': False}, {'product_structure_valid': False},
                  {'hard_constraints_satisfied': False}, {'user_intent_score': 0.2},
                  {'missing_requirements': ['A&B engraving']}, {'violations': ['wrong product']}):
        output, _ = await image({**evidence(), 'passed': True, **fault})
        require(not output.visual_review.passed, 'QUALITY_CREATIVE_HARD_EVIDENCE')
        try:
            ensure_image_output_deliverable(output)
        except ProductionWorkflowError:
            pass
        else:
            raise ValueError('QUALITY_WORKFLOW_HARD_EVIDENCE')
        count += 1
    for fault in ({'product_fidelity_score': 0.2}, {'scene_compliance_score': 0.2},
                  {'presentation_intent_satisfied': False}, {'missing_requirements': ['A&B engraving']},
                  {'violations': ['wrong product']}):
        output, failure, _ = await display({**evidence(), 'passed': True, **fault})
        require(output is None and not failure.rejected_reviews[0].passed, 'QUALITY_PRESENTATION_HARD_EVIDENCE')
        count += 1
    output, failure, _ = await display({**evidence(), 'same_person': False}, True)
    require(output is None and 'selected person identity' in ' '.join(failure.rejected_reviews[0].violations),
            'QUALITY_SELECTED_PERSON_IDENTITY')
    count += 1

    for field in ('reviewed', 'passed', 'product_structure_valid', 'missing_requirements', 'violations'):
        raw = evidence()
        del raw[field]
        output, provider = await image(raw)
        require(not output.visual_review.reviewed and not output.visual_review.passed
                and len(provider.images) == 1, 'QUALITY_CREATIVE_UNKNOWN')
        output, failure, provider = await display(raw)
        require(output is None and not failure.rejected_reviews[0].reviewed
                and len(provider.images) == 1, 'QUALITY_PRESENTATION_UNKNOWN')
        count += 2
    for field, value in (('same_person', 1), ('person_reference_sufficient', 'true'),
                         ('person_consistency_score', True), ('person_consistency_score', '0.98'),
                         ('person_consistency_score', float('nan')), ('person_count', True)):
        raw = {**evidence(), field: value}
        output, failure, provider = await display(raw, True)
        require(output is None and not failure.rejected_reviews[0].reviewed
                and len(provider.images) == 1, 'QUALITY_PERSON_STRICT_EVIDENCE')
        count += 1
    return count


def verify(root):
    root = Path(root)
    manifest = json.loads((root / 'designer-flow-source.json').read_bytes())
    require(manifest.get('role') == 'agent' and manifest.get('sourceCommit') == SOURCE,
            'QUALITY_SOURCE_COMMIT')
    # Parent verification has already checked the inventory. Keep the helper
    # callable on its own without importing tests, settings or runtime factories.
    before = list(sys.path)
    sys.path.insert(0, str(root))
    try:
        # Initialize the event loop first: Windows uses a local socket pair for
        # its own wakeup channel. All application imports and cases remain guarded.
        with asyncio.Runner() as runner, no_network(), previous_schemas(root) as old:
            cases = runner.run(behavior_checks(old))
    finally:
        sys.path[:] = before
    require(cases == 31, 'QUALITY_PROOF_CASE_COUNT')
    return {'restrictionSimplificationVerified': True, 'qualityAdvisoryVerified': True,
            'legacyDtoCompatible': True, 'restrictionQualityVerified': True,
            'restrictionQualityCases': cases,
            'qualityVerificationMode': 'offline-synthetic-responses',
            'qualityAdvisoryDeliveryVerified': True, 'qualityHardEvidenceVerified': True,
            'qualitySelectedPersonStrictVerified': True, 'qualityLegacyDtoVerified': True,
            'qualityVerificationPaidCalls': 0, 'qualityVerificationDatabaseWrites': 0,
            'qualityVerificationRuntimeStarted': False}


if __name__ == '__main__':
    print(json.dumps(verify(Path('/app')), sort_keys=True))
