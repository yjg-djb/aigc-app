"""Offline behavioral proof using synthetic local responses, never a real provider.

Successor to the sealed 2026-10-03 verifier; its historical source stays untouched.
The new pinned parent calls verify(/app, source_commit=<sealed business commit>).
The caller must verify the inventory and this helper hash before invoking it.
Only installed runtime dependencies are used; no pytest, Git, runtime startup,
credential reads, database writes or real network connections are needed.
"""
import asyncio
import base64
import copy
import json
import re
import struct
import sys
import zlib
from contextlib import ExitStack, contextmanager
from hashlib import sha256
from pathlib import Path
from types import ModuleType
from unittest.mock import patch
from uuid import NAMESPACE_URL, uuid4, uuid5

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


def local_png(identity=''):
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 1024, 1024, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress((b'\0' + (sha256(identity.encode()).digest()[:3] if identity else b'\x66\x77\x88') * 1024) * 1024))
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
        capture = ImageAssetCapture(['https://assets.example'], transport=httpx.MockTransport(
            lambda request: httpx.Response(200, content=local_png(str(request.url)),
                                           headers={'content-type': 'image/png'})))
        result = await ImageAgent(model_gateway, asset_capture=capture).execute(context('image_generation', {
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



async def refinement_checks():
    import httpx
    from app.agents.base import AgentExecutionError
    from app.agents.context import AgentContext
    from app.agents.image import ImageAgent
    from app.image_generation.capture import ImageAssetCapture
    from app.models.gateway import ModelGateway, model_failure_details
    from app.models.invocations import InvocationIdentity
    from app.models.providers.app_image import AppImageProvider
    from app.models.providers.base import ModelProvider
    from app.models.types import ModelCapability, ModelResponse
    from app.schemas.creative import DesignBrief
    from app.schemas.image_generation import ImageAgentOutput

    class RepairFixtureProvider(ModelProvider):
        def __init__(self, failures=None):
            self.failures = {0: 1} if failures is None else failures
            self.images, self.reviews, self.generated = [], [], []

        @property
        def provider_id(self):
            return 'offline-candidate-fixture'

        @property
        def capabilities(self):
            return frozenset({ModelCapability.IMAGE, ModelCapability.VISION})

        async def generate(self, request):
            # Exercise shared-agent overlap so another execution cannot supply pixels.
            await asyncio.sleep(0)
            variant = request.metadata['generation_variant']
            index = int(request.metadata['asset_index'])
            if request.capability is ModelCapability.IMAGE:
                self.images.append(request)
                urls = [
                    f"https://assets.example/{request.metadata['task_id']}/{variant}/{index + offset}.png"
                    for offset in range(request.parameters['count'])
                ]
                self.generated.extend(urls)
                output = {'images': [{'url': url, 'width': 1024, 'height': 1024} for url in urls]}
            else:
                require(request.capability is ModelCapability.VISION, 'REFINEMENT_FIXTURE_CAPABILITY')
                self.reviews.append(request)
                round_number = 0 if variant == 'initial' else int(variant.removeprefix('refine-'))
                output = evidence()
                if round_number < self.failures.get(index, 0):
                    output = {**output, 'missing_requirements': [f'restore requested engraving {index}']}
            return ModelResponse(provider=self.provider_id, model='local-fixture',
                                 capability=request.capability, output=output)

    def gateway(provider):
        return ModelGateway({provider.provider_id: provider},
                            {capability: provider.provider_id for capability in provider.capabilities})

    def execution(count=1, refs=1, rounds=2):
        references = [f'https://catalog.example/template-{index}.png' for index in range(refs)]
        brief = DesignBrief(title='Silver ring', user_request='Engrave pp&zz exactly in this order',
                            product_type='ring', reference_urls=references)
        return AgentContext(task_id=uuid4(), user_id=uuid4(), project_id=uuid4(),
                            category='image_generation', input={
                                'design_brief': brief.model_dump(mode='json'),
                                'reference_images': references, 'count': count,
                                'max_auto_refine': rounds})

    def capture():
        def reply(request):
            require(request.method == 'GET' and request.url.host == 'assets.example',
                    'REFINEMENT_CAPTURE_SCOPE')
            return httpx.Response(200, content=local_png(str(request.url)),
                                  headers={'content-type': 'image/png'})
        return ImageAssetCapture(['https://assets.example'], transport=httpx.MockTransport(reply))

    async def run(provider, task, with_capture=True):
        agent = ImageAgent(gateway(provider), asset_capture=capture() if with_capture else None)
        return ImageAgentOutput.model_validate((await agent.execute(task)).output)

    def pixels(uri):
        require(uri.startswith('data:image/png;base64,'), 'REFINEMENT_INLINE_PIXELS_REQUIRED')
        return base64.b64decode(uri.partition(',')[2], validate=True)

    cases = 0
    for refs in (0, 1, 3):
        provider, task = RepairFixtureProvider(), execution(refs=refs)
        output = await run(provider, task)
        require(len(provider.images) == len(provider.reviews) == 2, 'REFINEMENT_CALL_COUNT')
        original = provider.images[0].parameters['reference_images']
        repair = provider.images[1]
        references = repair.parameters['reference_images']
        require(len(references) == len(original) + 1 and references[:-1] == original
                and references[-1] == provider.reviews[0].parameters['image_url']
                and pixels(references[-1]) == local_png(provider.generated[0]),
                'REFINEMENT_REFERENCE_ORDER')
        require(f'Image {refs + 1} is the previous generated candidate' in repair.prompt
                and 'Engrave pp&zz exactly in this order' in repair.prompt,
                'REFINEMENT_REFERENCE_ROLES')
        require(all(req.parameters['requirements'].get('reference_image_url')
                    == (original[0] if original else None) for req in provider.reviews),
                'REFINEMENT_ORIGINAL_REVIEW_AUTHORITY')
        require(output.visual_review.passed and output.auto_refine_count == 1
                and output.asset_reviews[0].generation_variant == 'refine-1'
                and output.images[0].asset_id == output.asset_reviews[0].asset_id
                and output.images[0].content_sha256 == output.asset_reviews[0].content_sha256,
                'REFINEMENT_OUTPUT_IDENTITY')
        require('data:image/' not in output.model_dump_json()
                and all('data:image/' not in json.dumps(req.metadata) for req in provider.images),
                'REFINEMENT_PERSISTED_INLINE_PIXELS')
        cases += 1

    provider, task = RepairFixtureProvider({0: 0, 1: 2, 2: 1}), execution(count=3)
    output = await run(provider, task)
    require([req.metadata['asset_index'] for req in provider.images] == ['0', '1', '2', '1']
            and [req.parameters['count'] for req in provider.images] == [3, 1, 1, 1]
            and [review.generation_variant for review in output.asset_reviews]
            == ['initial', 'refine-2', 'refine-1']
            and output.images[0].url == provider.generated[0]
            and output.auto_refine_count == 2 and len(provider.generated) == 6,
            'REFINEMENT_FAILED_ASSET_ONLY')
    for image, review in zip(output.images, output.asset_reviews, strict=True):
        require(image.asset_id == review.asset_id
                and review.reference_sha256 == sha256(image.url.encode()).hexdigest()
                and review.content_sha256 == image.content_sha256, 'REFINEMENT_ASSET_BINDING')
    for req in provider.images[1:]:
        previous = 'initial' if req.metadata['generation_variant'] == 'refine-1' else 'refine-1'
        reviewed = [entry for entry in provider.reviews
                    if entry.metadata['asset_index'] == req.metadata['asset_index']
                    and entry.metadata['generation_variant'] == previous]
        require(len(reviewed) == 1
                and req.parameters['reference_images'][-1] == reviewed[0].parameters['image_url'],
                'REFINEMENT_PREVIOUS_VARIANT_BINDING')
    identities = [InvocationIdentity.from_request(req).model_dump_json() for req in provider.images]
    require(len(set(identities)) == len(identities), 'REFINEMENT_INVOCATION_IDENTITY')
    cases += 1

    provider = RepairFixtureProvider()
    shared = ImageAgent(gateway(provider), asset_capture=capture())
    tasks = [execution(), execution()]
    await asyncio.gather(*(shared.execute(task) for task in tasks))
    candidates = []
    for task in tasks:
        calls = [req for req in provider.images if req.metadata['task_id'] == str(task.task_id)]
        initial = [url for url in provider.generated if f'/{task.task_id}/initial/' in url]
        require(len(calls) == 2 and len(initial) == 1, 'REFINEMENT_EXECUTION_CALLS')
        candidate = calls[1].parameters['reference_images'][-1]
        require(pixels(candidate) == local_png(initial[0])
                and all(req.metadata['user_id'] == str(task.user_id)
                        and req.metadata['project_id'] == str(task.project_id) for req in calls),
                'REFINEMENT_EXECUTION_BINDING')
        candidates.append(candidate)
    require(len(set(candidates)) == 2, 'REFINEMENT_EXECUTION_PIXELS')
    cases += 1

    for with_capture, refs, code in (
        (False, 1, 'IMAGE_REFINEMENT_SOURCE_UNAVAILABLE'),
        (True, 4, 'IMAGE_REFINEMENT_REFERENCE_LIMIT'),
    ):
        provider = RepairFixtureProvider()
        try:
            await run(provider, execution(refs=refs), with_capture=with_capture)
        except AgentExecutionError as error:
            require(model_failure_details(error) == {'failure_code': code}, 'REFINEMENT_REFUSAL_CODE')
        else:
            raise ValueError('REFINEMENT_UNTRUSTED_SOURCE_ACCEPTED')
        require(len(provider.images) == len(provider.reviews) == 1, 'REFINEMENT_EXTRA_CALL_ON_REFUSAL')
        cases += 1

    calls = []
    def receipt(request):
        require(request.method == 'POST' and request.url.path == '/api/ai/scenes',
                'REFINEMENT_APP_REQUEST_SCOPE')
        payload = json.loads(request.content)
        calls.append((payload, request.headers.get('Idempotency-Key')))
        return httpx.Response(200, json={'generationId': 'local-completed', 'status': 'completed',
                                        'imageUrl': 'https://assets.example/local-result.png'})
    adapter = AppImageProvider(base_url='https://api.example', transport=httpx.MockTransport(receipt))
    reference_request = provider.images[0]
    for index in ('0', '1', '1'):
        request = reference_request.model_copy(update={'metadata': {
            **reference_request.metadata, 'generation_variant': 'refine-1', 'asset_index': index}})
        await adapter.generate(request)
    seed = ':'.join((reference_request.metadata['task_id'], 'design', 'refine-1'))
    expected = [str(uuid5(NAMESPACE_URL, seed)),
                str(uuid5(NAMESPACE_URL, seed + ':asset-1')),
                str(uuid5(NAMESPACE_URL, seed + ':asset-1'))]
    require([header for _, header in calls] == expected
            and [payload['idempotency_key'] for payload, _ in calls] == expected
            and expected[0] != expected[1], 'REFINEMENT_PROVIDER_IDEMPOTENCY')
    cases += 1
    return cases



async def composition_checks():
    import httpx
    from app.agents.context import AgentContext
    from app.agents.creative import CreativeAgent
    from app.agents.image import ImageAgent
    from app.image_generation.capture import ImageAssetCapture
    from app.models.gateway import ModelGateway
    from app.models.providers.base import ModelProvider
    from app.models.types import ModelCapability, ModelResponse
    from app.schemas.creative import CreativeAgentOutput
    from app.schemas.image_generation import ImageAgentOutput
    from app.skills.base import SkillContext
    from app.skills.image_generation import PromptSkill
    from app.skills.source_composition import TEMPLATE_EDIT_SOURCE_COMPOSITION

    class CompositionFixtureProvider(ModelProvider):
        def __init__(self):
            self.images, self.reviews = [], []

        @property
        def provider_id(self):
            return 'offline-source-composition-fixture'

        @property
        def capabilities(self):
            return frozenset({ModelCapability.IMAGE, ModelCapability.VISION})

        async def generate(self, request):
            if request.capability is ModelCapability.IMAGE:
                self.images.append(request)
                output = {'images': [{'url': 'https://assets.example/composition.png',
                                      'width': 1024, 'height': 1024}]}
            else:
                require(request.capability is ModelCapability.VISION, 'COMPOSITION_FIXTURE_CAPABILITY')
                self.reviews.append(request)
                output = evidence()
            return ModelResponse(provider=self.provider_id, model='local-fixture',
                                 capability=request.capability, output=output)

    def context(category, data):
        return AgentContext(task_id=uuid4(), user_id=uuid4(), project_id=uuid4(),
                            category=category, input=data)

    source = 'https://catalog.example/template.png'
    scenarios = (
        (('月弧素圈银白戒指，保持简约柔和弧面，在内圈刻pp&zz一生一世，'
         '细腻阴刻，外圈干净素面，突出低调耐看的纪念感。'), '戒指', 'standard', True),
        ('帮我在戒指刻上pp&zz一生一世，其他不变', '戒指', 'direct', True),
        ('给戒指刻上pp&zz；展示正面、侧面和内圈的多角度设计板', '戒指', 'direct', True),
        ('把这个手机壳改成蓝色，其他不变', '手机壳', 'direct', False),
    )
    cases = 0
    for text, product, mode, active in scenarios:
        creative = CreativeAgentOutput.model_validate((await CreativeAgent(ModelGateway()).execute(
            context('creative', {'text': text, 'product_type': product, 'images': [source]})
        )).output)
        brief = creative.design_brief
        before = brief.model_dump(mode='json')
        require(brief.interpretation_policy.mode.value == mode, 'COMPOSITION_FIXTURE_INTENT_MODE')
        if mode == 'standard':
            require(brief.creative_expression_policy.mode.value == 'personalized',
                    'COMPOSITION_FIXTURE_EXPRESSION_MODE')
        require(bool(brief.identity_fingerprint.required_views
                and before['category_capability']['professional_contract']['visual_identity']['required_views']),
                'COMPOSITION_CATEGORY_DEFAULTS_REQUIRED')
        prompt = await PromptSkill().execute(brief, SkillContext(request_id='offline-source-proof', metadata={}))
        provider = CompositionFixtureProvider()
        gateway = ModelGateway({provider.provider_id: provider},
                               {capability: provider.provider_id for capability in provider.capabilities})
        capture = ImageAssetCapture(['https://assets.example'], transport=httpx.MockTransport(
            lambda request: httpx.Response(200, content=local_png(str(request.url)),
                                           headers={'content-type': 'image/png'})))
        output = ImageAgentOutput.model_validate((await ImageAgent(gateway, asset_capture=capture).execute(
            context('image_generation', {'design_brief': before, 'reference_images': [source],
                                        'max_auto_refine': 0})
        )).output)
        require(len(provider.images) == len(provider.reviews) == 1
                and output.visual_review.passed and output.auto_refine_count == 0, 'COMPOSITION_ACTUAL_CHAIN')
        requirements = provider.reviews[0].parameters['requirements']
        require(text in prompt.prompt and text in provider.images[0].prompt
                and requirements['original_request'] == text
                and requirements['current_revision'] == brief.design_spec.current_revision
                and requirements['must_have'] == brief.design_spec.must_have
                and requirements['must_not_lose'] == brief.design_spec.must_not_lose
                and requirements['must_avoid'] == brief.design_spec.must_avoid
                and requirements['reference_image_url'] == source
                and provider.images[0].parameters['reference_images'] == [source],
                'COMPOSITION_ORIGINAL_INTENT_PRESERVED')
        expected_identity = copy.deepcopy(before['identity_fingerprint'])
        expected_capability = copy.deepcopy(before['category_capability'])
        if active:
            require(TEMPLATE_EDIT_SOURCE_COMPOSITION in prompt.prompt
                    and TEMPLATE_EDIT_SOURCE_COMPOSITION in provider.images[0].prompt
                    and requirements.get('source_composition_policy') == TEMPLATE_EDIT_SOURCE_COMPOSITION
                    and 'one coherent reviewable design board containing:' not in provider.images[0].prompt
                    and 'EXPLICIT COMPOSITION PRIORITY' in provider.images[0].prompt,
                    'COMPOSITION_SCOPE_REQUIRED')
            expected_identity.pop('required_views')
            contract = expected_capability['professional_contract']
            contract['visual_identity'].pop('required_views')
            contract['production'].pop('handoff_artifacts')
            contract['creative_affordance'].pop('required_state_views')
        else:
            require(TEMPLATE_EDIT_SOURCE_COMPOSITION not in prompt.prompt
                    and 'source_composition_policy' not in requirements
                    and 'PHONE-CASE STATE PROTOCOL' in provider.images[0].prompt,
                    'COMPOSITION_SPECIAL_PROTOCOL_PRESERVED')
        require(requirements['identity_fingerprint'] == expected_identity
                and requirements['category_capability'] == expected_capability,
                'COMPOSITION_ONLY_CATEGORY_VIEW_PROJECTION')
        require(brief.model_dump(mode='json') == before
                and creative.design_brief.identity_fingerprint.required_views
                == before['identity_fingerprint']['required_views'],
                'COMPOSITION_PERSISTED_BRIEF_CHANGED')
        cases += 1
    return cases


def verify(root, *, source_commit):
    require(type(source_commit) is str and re.fullmatch('[a-f0-9]{40}', source_commit) is not None,
            'CREATION_REPAIR_SOURCE_COMMIT_REQUIRED')
    root = Path(root)
    manifest = json.loads((root / 'designer-flow-source.json').read_bytes())
    require(manifest.get('role') == 'agent' and manifest.get('sourceCommit') == source_commit,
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
            refinement_cases = runner.run(refinement_checks())
            composition_cases = runner.run(composition_checks())
    finally:
        sys.path[:] = before
    require(cases == 31, 'QUALITY_PROOF_CASE_COUNT')
    require(refinement_cases == 8, 'REFINEMENT_PROOF_CASE_COUNT')
    require(composition_cases == 4, 'COMPOSITION_PROOF_CASE_COUNT')
    return {'sourceCompositionVerified': True, 'sourceCompositionCases': composition_cases,
            'creationRepairSourceCommit': source_commit,
            'creationRepairVerificationMode': 'offline-synthetic-responses',
            'candidateRefinementVerified': True, 'candidateRefinementCases': refinement_cases,
            'candidateReferenceOrderVerified': True, 'candidateIdentityVerified': True,
            'candidateExecutionIsolationVerified': True,
            'candidateRefusalBeforeExtraCallVerified': True,
            'candidateProviderIdempotencyVerified': True,
            'candidatePixelsNotPersistedVerified': True,
            'restrictionSimplificationVerified': True, 'qualityAdvisoryVerified': True,
            'legacyDtoCompatible': True, 'restrictionQualityVerified': True,
            'restrictionQualityCases': cases,
            'qualityVerificationMode': 'offline-synthetic-responses',
            'qualityAdvisoryDeliveryVerified': True, 'qualityHardEvidenceVerified': True,
            'qualitySelectedPersonStrictVerified': True, 'qualityLegacyDtoVerified': True,
            'qualityVerificationPaidCalls': 0, 'qualityVerificationDatabaseWrites': 0,
            'qualityVerificationRuntimeStarted': False}


if __name__ == '__main__':
    require(len(sys.argv) == 2, 'CREATION_REPAIR_SOURCE_COMMIT_REQUIRED')
    print(json.dumps(verify(Path('/app'), source_commit=sys.argv[1]), sort_keys=True))
