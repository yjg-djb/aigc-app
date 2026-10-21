"""Generation-only projection diagnostics; immutable source and value-free histograms."""
import ast
import hashlib
import json
import math
import sys
import types

SOURCE_SHA = '5f1dd927b13afa290b03988eb51e8332cda3467916fed0927f234e87f0f8ad1a'
SOURCE_BYTES = 10014
TABLE = 'ai_designer_generations'
TABLES = {'product_templates', 'ai_designer_turns', TABLE, 'ai_generation_jobs',
          'ai_agent_submissions', 'agent_runtime_tasks'}
REASONS = {'ROOT_SHAPE', 'INPUT_LIMIT', 'JSON_SHAPE', 'JSON_DUPLICATE_KEY',
           'JSON_INVALID', 'AGENT_BINDING', 'UNBOUND_AGENT_INPUT', 'PROMPT_INPUT_MISMATCH',
           'TASK_STATUS', 'RUNTIME_BRANCH', 'TABLE_UNSUPPORTED'}
FIELDS = {'snapshot', 'template', 'attributes', 'design', 'command', 'referenceCatalog',
          'referenceMaterialIds', 'id', 'agent', 'projectId', 'expectedPriceVersion', 'input',
          'fingerprint', 'creative_agent', 'designer_origin', 'creative', 'image',
          'presentation', 'skip_presentation', 'project_id', 'idempotency_key', 'user_id',
          'prompt_id', 'prompt_version', 'prompt_variables', 'provider', 'model', 'count',
          'width', 'height', 'reference_images', 'composition'}
OBJECT_SITES = {
    ('project_compositions', 251): 'ROW', ('designer', 163): 'SNAPSHOT_REQUIRED',
    ('designer', 167): 'SNAPSHOT_ALLOWED', ('designer', 179): 'SNAPSHOT_SECTIONS',
    ('designer', 183): 'COMMAND', ('wrapped', 143): 'CREATIVE_WRAPPER',
    ('wrapped', 145): 'DESIGNER_ORIGIN', ('production', 126): 'PRODUCTION',
    ('production', 127): 'CREATIVE', ('production', 132): 'PRESENTATION',
    ('production', 135): 'IMAGE', ('production', 138): 'COMPOSITION',
}
DIRECT_SITES = {
    ('designer', 180): 'REFERENCE_CATALOG_TYPE', ('designer', 181): 'REFERENCE_IDS_TYPE',
    ('designer', 184): 'COMMAND_AGENT', ('production', 127): 'CREATIVE_NONEMPTY',
    ('production', 128): 'API_IDENTIFIERS', ('production', 130): 'SKIP_PRESENTATION_TYPE',
    ('bounded.visit', 63): 'INPUT_NODES_OR_DEPTH', ('bounded.visit', 66): 'INPUT_STRING_LENGTH',
    ('bounded.visit', 70): 'INPUT_KEY_TYPE', ('bounded.visit', 77): 'INPUT_VALUE_TYPE',
    ('bounded.visit', 78): 'INPUT_FINITE_NUMBER', ('bounded.visit', 80): 'INPUT_BYTES',
}


class SummaryRefused(ValueError):
    pass


def require(ok, code):
    if not ok:
        raise SummaryRefused('GENERATION_REASON_' + code)


def canonical(value):
    stack, nodes = [(value, 0)], 0
    while stack:
        item, depth = stack.pop()
        nodes += 1
        require(nodes <= 200000 and depth <= 48, 'INPUT_LIMIT')
        kind = type(item)
        if kind is dict:
            require(all(type(key) is str and len(key) <= 1048576 for key in item), 'INPUT_SHAPE')
            require(nodes + len(stack) + len(item) <= 200000, 'INPUT_LIMIT')
            stack.extend((child, depth + 1) for child in item.values())
        elif kind is list:
            require(nodes + len(stack) + len(item) <= 200000, 'INPUT_LIMIT')
            stack.extend((child, depth + 1) for child in item)
        elif kind is int:
            require(item.bit_length() <= 1024, 'INPUT_LIMIT')
        elif kind is str:
            require(len(item) <= 24 * 1024 * 1024, 'INPUT_LIMIT')
        else:
            require(item is None or kind is bool or kind is float and math.isfinite(item), 'INPUT_SHAPE')
    try:
        raw = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
    except (ValueError, TypeError, UnicodeError, OverflowError, RecursionError):
        raise SummaryRefused('GENERATION_REASON_INPUT_ENCODING') from None
    require(len(raw) <= 24 * 1024 * 1024, 'INPUT_LIMIT')
    return raw


def source_namespace(source):
    require(type(source) is bytes and len(source) == SOURCE_BYTES
            and hashlib.sha256(source).hexdigest() == SOURCE_SHA, 'SOURCE_PIN')
    tree = ast.parse(source)
    source_lines = source.decode().splitlines()
    # Every emitted location must correspond to a call in this exact pinned AST.
    spans = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Call):
            spans.append((node.lineno, node.end_lineno))
    for function, line in (*OBJECT_SITES, *DIRECT_SITES):
        require(any(start <= line <= end for start, end in spans), 'SOURCE_SITE')
        require(line <= len(source_lines), 'SOURCE_SITE')
    ns = {'__name__': 'independent_generation_projection'}
    exec(compile(source, 'pinned-generation-projector', 'exec'), ns)
    codes = {}
    for name, value in ns.items():
        if type(value) is types.FunctionType:
            codes[value.__code__] = name
    for value in ns['bounded'].__code__.co_consts:
        if type(value) is types.CodeType and value.co_name == 'visit':
            codes[value] = 'bounded.visit'
    return ns, codes, spans


def capture(frame, codes, spans, code):
    require(type(code) is str and code in REASONS, 'SOURCE_REASON')
    chain, first_locals, seen_recursive = [], None, set()
    traversed = 0
    while frame is not None:
        traversed += 1
        require(traversed <= 96, 'SOURCE_STACK')
        name = codes.get(frame.f_code)
        if name is not None:
            line = frame.f_lineno
            require(any(start <= line <= end for start, end in spans), 'SOURCE_SITE')
            if first_locals is None:
                first_locals = frame.f_locals
            # Alternating dict/list recursion can repeat two call sites many times.
            # Retain each fixed recursive location once, including the failure site.
            point = (name, line)
            if name != 'bounded.visit' or point not in seen_recursive:
                chain.append(point)
            if name == 'bounded.visit':
                seen_recursive.add(point)
            if name == 'project_compositions':
                break
        frame = frame.f_back
    require(chain and chain[-1][0] == 'project_compositions' and len(chain) <= 16, 'SOURCE_STACK')
    origin = chain[0]
    missing, extra = [], 0
    if origin[0] == 'obj':
        require(origin[1] in (86, 87, 88) and len(chain) >= 2, 'SOURCE_SITE')
        site = OBJECT_SITES.get(chain[1])
        condition = {86: 'OBJECT_TYPE', 87: 'REQUIRED_FIELDS', 88: 'ALLOWED_FIELDS'}[origin[1]]
        value, required, allowed = (first_locals.get(key) for key in ('value', 'required', 'allowed'))
        if origin[1] == 87:
            require(type(value) is dict and type(required) in (tuple, list, set, frozenset), 'SOURCE_FIELDS')
            require(all(type(key) is str and key in FIELDS for key in required), 'SOURCE_FIELDS')
            missing = sorted(set(required) - value.keys())
            require(missing, 'SOURCE_FIELDS')
        if origin[1] == 88:
            require(type(value) is dict and type(allowed) in (tuple, list, set, frozenset), 'SOURCE_FIELDS')
            require(all(type(key) is str and key in FIELDS for key in allowed), 'SOURCE_FIELDS')
            extra = sum(key not in allowed for key in value)
            require(extra > 0, 'SOURCE_FIELDS')
    else:
        site = DIRECT_SITES.get(origin)
        condition = 'DIRECT_REQUIREMENT'
    require(site is not None, 'SOURCE_SITE')
    return {'reason': code, 'site': site, 'condition': condition, 'chain': tuple(chain),
            'missing': missing, 'extra': extra}


def summarize(snapshot, report, source):
    """Reproject generations only after a successful original scan; preserve its verdicts."""
    before = canonical(snapshot)
    digest = hashlib.sha256(before).hexdigest()
    require(type(report) is dict and report.get('snapshotSha256') == digest, 'REPORT_DIGEST')
    require(type(snapshot) is dict and set(snapshot) == {'format', 'tables'}
            and snapshot['format'] == 'ido-review11-process-snapshot-v1', 'SNAPSHOT_SHAPE')
    require(type(snapshot['tables']) is dict and set(snapshot['tables']) == TABLES, 'SNAPSHOT_SHAPE')
    table = snapshot['tables'][TABLE]
    require(type(table) is dict and set(table) == {'totalRows', 'rows'}, 'TABLE_SHAPE')
    count, rows = table['totalRows'], table['rows']
    require(type(count) is int and 0 <= count <= 5000 and type(rows) is list and len(rows) == count, 'ROW_COUNT')
    require(type(report.get('tables')) is dict and type(report['tables'].get(TABLE)) is dict, 'REPORT_SHAPE')
    original = report['tables'][TABLE]
    names = ('rows', 'compatible', 'incompatible', 'unknown', 'absent', 'valuesClassified')
    require(all(type(original.get(key)) is int and 0 <= original[key] <= 5000 for key in names), 'REPORT_COUNTS')
    require(original['rows'] == count and sum(original[key] for key in ('compatible', 'incompatible', 'unknown', 'absent')) == count, 'REPORT_COUNTS')
    ns, codes, spans = source_namespace(source)
    original_require = ns['require']
    pending, capture_failed = [], False

    def observe(ok, code='ROOT_SHAPE'):
        nonlocal capture_failed
        if not ok:
            frame = sys._getframe(1)
            try:
                pending.append(capture(frame, codes, spans, code))
            except SummaryRefused:
                capture_failed = True
            finally:
                del frame
        return original_require(ok, code)

    ns['require'] = observe
    outcomes = {'present': 0, 'absent': 0, 'unknown': 0}
    reasons, sites, missing, extras = {}, {}, {}, {}
    values = 0
    for row in rows:
        pending.clear()
        capture_failed = False
        result = ns['project_compositions'](TABLE, row)
        require(not capture_failed, 'CAPTURE_FAILED')
        require(type(result) is dict and set(result) == {'status', 'reason', 'compositions'}, 'PROJECTOR_RESULT')
        status, reason, compositions = (result[key] for key in ('status', 'reason', 'compositions'))
        require(status in outcomes and type(compositions) is list, 'PROJECTOR_RESULT')
        outcomes[status] += 1
        if status == 'present':
            require(reason == 'COMPOSITION_INPUT' and len(compositions) == 1 and not pending, 'PROJECTOR_RESULT')
            values += 1
        elif status == 'absent':
            require(reason == 'KNOWN_INPUT_WITHOUT_COMPOSITION' and compositions == [] and not pending, 'PROJECTOR_RESULT')
        else:
            require(reason in REASONS and compositions == [] and len(pending) <= 1, 'PROJECTOR_RESULT')
            reasons[reason] = reasons.get(reason, 0) + 1
            if pending:
                detail = pending[0]
                require(detail['reason'] == reason, 'PROJECTOR_RESULT')
            else:
                detail = {'reason': reason, 'site': 'UNTRACED_SOURCE_EXCEPTION',
                          'condition': 'SOURCE_EXCEPTION', 'chain': (), 'missing': [], 'extra': 0}
            key = (reason, detail['site'], detail['condition'], detail['chain'])
            sites[key] = sites.get(key, 0) + 1
            for field in detail['missing']:
                key = (detail['site'], field)
                missing[key] = missing.get(key, 0) + 1
            if detail['extra']:
                current = extras.setdefault(detail['site'], {'rows': 0, 'totalExtraFields': 0, 'maximumExtraFields': 0})
                current['rows'] += 1
                current['totalExtraFields'] += detail['extra']
                current['maximumExtraFields'] = max(current['maximumExtraFields'], detail['extra'])
    require(outcomes['unknown'] <= original['unknown'] and outcomes['absent'] == original['absent'], 'ACCOUNTING')
    require(values == original['valuesClassified'] == outcomes['present'], 'ACCOUNTING')
    classifier_unknown = original['unknown'] - outcomes['unknown']
    require(outcomes['present'] == original['compatible'] + original['incompatible'] + classifier_unknown, 'ACCOUNTING')
    require(sum(outcomes.values()) == count and sum(reasons.values()) == sum(sites.values()) == outcomes['unknown'], 'ACCOUNTING')
    after = canonical(snapshot)
    require(after == before and hashlib.sha256(after).hexdigest() == digest, 'INPUT_CHANGED')
    result = {
        'format': 'ido-review11-generation-projection-reasons-v1', 'table': TABLE,
        'rows': count, **outcomes, 'valuesClassified': values, 'classifierUnknownRows': classifier_unknown,
        'unknownReasonCounts': dict(sorted(reasons.items())),
        'failureSites': [{'reason': key[0], 'site': key[1], 'condition': key[2],
                          'callChain': [{'function': name, 'line': line} for name, line in key[3]],
                          'rows': rows_count} for key, rows_count in sorted(sites.items())],
        'missingExpectedFields': [{'site': site, 'field': field, 'rows': amount}
                                  for (site, field), amount in sorted(missing.items())],
        'extraFieldCounts': [{'site': site, **counts} for site, counts in sorted(extras.items())],
        'projectorSha256': SOURCE_SHA, 'snapshotSha256': digest,
        'callChainsCollapseRepeatedRecursiveSites': True,
        'snapshotUnchanged': True, 'originalVerdictsUnchanged': True, 'rawValuesEmitted': False,
        'wholeDatabaseCompatibilityVerified': False, 'rolloutReady': False,
    }
    require(len(canonical(result)) <= 65536 and len(sites) <= 64 and len(missing) <= 128, 'OUTPUT_LIMIT')
    return result
