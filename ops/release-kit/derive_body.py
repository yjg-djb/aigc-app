
# ---- release-kit generic runtime derivation (ops/release-kit/derive_body.py) ----
# Appended after a release's generated constants. One body for every release shape: the API image may change
# (IMAGE != OLD_IMAGE), the management web may change (WEB_CHANGE), API environment values may be added (ENV_ADD);
# everything else in the parent runtime is relocated byte-for-byte or refused.


def require(ok, code='REVIEW_DERIVATION_REFUSED'):
    if ok is not True: raise ValueError(code)

def sha(raw): return hashlib.sha256(raw).hexdigest()
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
def pin(raw): return dict(bytes=len(raw), sha256=sha(raw))


def safe(name):
    path = PurePosixPath(name)
    require(bool(name) and not path.is_absolute() and path.as_posix() == name and '..' not in path.parts
            and '\\' not in name and ':' not in name, 'REVIEW_RUNTIME_PATH')


def literal(text, node, replacement):
    segment = ast.get_source_segment(text, node)
    require(segment is not None and text.count(segment) == 1, 'REVIEW_LITERAL_AMBIGUOUS')
    return text.replace(segment, repr(replacement))


def served_web(web_read):
    """Built bundle -> the management serving contract the live edge consumes; asset bytes unchanged."""
    raw = web_read('management-web-manifest.json')
    require(WEB is not None and sha(raw) == WEB, 'REVIEW_WEB_MANIFEST_CHANGED')
    built = json.loads(raw)
    require(built['format'] == 'ido-purchase-management-web-v1' and built['sourceManifestSha256'] == WEB_SOURCE
            and built['sourceCommits'] == dict(baseline=SOURCE, pricing=SOURCE)
            and built['basePath'] == '/manage/' and built['environment']['VITE_APP_RUNTIME_MODE'] == 'staging'
            and len(built['files']) == WEB_FILES, 'REVIEW_WEB_SCOPE')
    web = {}
    for row in built['files']:
        safe(row['path']); require(row['path'] not in web, 'REVIEW_WEB_DUPLICATE')
        content = web_read(row['path'])
        require(pin(content) == {k: row[k] for k in ('bytes', 'sha256')}, 'REVIEW_WEB_CHANGED')
        web[row['path']] = content
    served = copy.deepcopy(built); served.update(format='ido-management-web-v1', origin='https://staging.fcztcx.com')
    web['management-web-manifest.json'] = canonical(served)
    return web


def derive(read, web_read=None):
    if IMAGE_CHANGE: require(IMAGE is not None and IMAGE != OLD_IMAGE and IMAGE_SOURCE is not None, 'REVIEW_IMAGE_UNSET')
    else: require(IMAGE == OLD_IMAGE and IMAGE_SOURCE is not None, 'REVIEW_IMAGE_CHANGED')
    require(IMAGE_CHANGE or WEB_CHANGE or bool(ENV_ADD), 'REVIEW_NOTHING_CHANGES')
    if WEB_CHANGE: require(WEB_FILES is not None and SOURCE is not None, 'REVIEW_WEB_SCOPE')
    raw = read('ai-deployment-manifest.json')
    require(sha(raw) == PARENT, 'REVIEW_PARENT_MANIFEST_CHANGED')
    parent = json.loads(raw)
    require(parent['destination'] == BEFORE and parent['executionId'] == ID
            and parent['newTemplateSha256'] == OLD_TEMPLATE and len(parent['files']) == PARENT_FILES, 'REVIEW_PARENT_SCOPE')
    current = {}
    for name, expected in parent['files'].items():
        safe(name); content = read(name)
        require(pin(content) == expected, 'REVIEW_PARENT_FILE_CHANGED')
        current[name] = content
    require(sha(current['management-web/management-web-manifest.json']) == OLD_WEB, 'REVIEW_LIVE_WEB_CHANGED')
    prior = parent[PRIOR_KEY]
    require(all(prior.get(key) == value for key, value in PRIOR_EXPECT.items())
            and sha(current[JAR]) == parent['creationReview18Release']['pluginSha256']
            and sha(current[SETUP]) == parent['creationReview18Release']['setupSha256'], 'REVIEW_PARENT_IMAGE_CHANGED')
    require(current[EDGE].count(CARD_ROUTE) == 1, 'REVIEW_EDGE_ROUTES_CHANGED')
    # Every runtime file moves to the new root (the plugin jar stays byte-equal); a changed web replaces the old one whole.
    files = {n: (b if n == JAR else b.replace(BEFORE.encode(), AFTER.encode())) for n, b in current.items()
             if not (WEB_CHANGE and n.startswith('management-web/'))}
    if WEB_CHANGE:
        web = served_web(web_read)
        files.update({'management-web/' + n: b for n, b in web.items()})
        new_web = sha(web['management-web-manifest.json'])
        require(new_web != OLD_WEB and files[EDGE].count(OLD_WEB.encode()) == 1, 'REVIEW_EDGE_WEB_PIN')
        # Only the edge's pinned web manifest changes; its routes and media bounds stay byte-equal.
        files[EDGE] = files[EDGE].replace(OLD_WEB.encode(), new_web.encode())
        # The start validator pins every mounted web byte on its own; update that literal, never disable it.
        name = 'runtime/linux-start.py'; text = files[name].decode()
        previous = {n.removeprefix('management-web/'): pin(b) for n, b in current.items() if n.startswith('management-web/')}
        nodes = []
        for node in ast.walk(ast.parse(text)):
            if isinstance(node, ast.Dict):
                try:
                    if ast.literal_eval(node) == previous: nodes.append(node)
                except (ValueError, TypeError):
                    continue
        require(len(nodes) == 1, 'REVIEW_MOUNTED_WEB_PINS')
        files[name] = literal(text, nodes[0], {n: pin(b) for n, b in sorted(web.items())}).encode()
    else:
        new_web = OLD_WEB

    name = 'runtime/linux-release.py'; text = files[name].decode()
    nodes = [n for n in ast.walk(ast.parse(text)) if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'ROOT_PARTS' for t in n.targets)]
    require(len(nodes) == 1 and ast.literal_eval(nodes[0].value) == ('srv', 'ido-mobile-candidate-v1', PurePosixPath(BEFORE).name, 'release'), 'REVIEW_RELEASE_ROOT')
    files[name] = literal(text, nodes[0].value, ('srv', 'ido-mobile-candidate-v1', PurePosixPath(AFTER).name, 'release')).encode()

    name = 'runtime/linux-runtime-template.json'
    require(sha(current[name]) == OLD_TEMPLATE, 'REVIEW_TEMPLATE_CHANGED')
    original = json.loads(current[name].replace(BEFORE.encode(), AFTER.encode()))
    template = copy.deepcopy(original)
    services = template['compose']['services']
    environment = services['api']['environment']
    require(services['api']['image'] == OLD_IMAGE and services['agent']['image'] == OLD_AGENT_IMAGE == AGENT_IMAGE
            and all(environment.get(k) == v for k, v in ENV_REQUIRE.items()) and not set(ENV_ADD) & set(environment), 'REVIEW_TEMPLATE_SCOPE')
    # The only service changes: the API image and the added API environment values. Mounts, limits and the engine stay.
    services['api']['image'] = IMAGE
    environment.update(ENV_ADD)
    for launcher in template['launchers']:
        path = 'release/' + ID + '/' + launcher['name']
        require(pin(current[path]) == {k: launcher[k] for k in ('bytes', 'sha256')}, 'REVIEW_LAUNCHER_CHANGED')
        launcher.update(pin(files[path]))
    restored = copy.deepcopy(template)
    restored['compose']['services']['api']['image'] = OLD_IMAGE
    for key in ENV_ADD: del restored['compose']['services']['api']['environment'][key]
    for launcher in restored['launchers']:
        launcher.update(pin(current['release/' + ID + '/' + launcher['name']]))
    require(restored == original, 'REVIEW_UNEXPECTED_TEMPLATE_CHANGE')
    files[name] = canonical(template)
    new_template = sha(files[name])
    require(files['runtime/linux-runtime.py'].count(OLD_TEMPLATE.encode()) == 1, 'REVIEW_TEMPLATE_BINDING')
    files['runtime/linux-runtime.py'] = files['runtime/linux-runtime.py'].replace(OLD_TEMPLATE.encode(), new_template.encode())

    manifest = copy.deepcopy(parent)
    manifest.update(destination=AFTER, parentManifestSha256=PARENT, oldTemplateSha256=OLD_TEMPLATE, newTemplateSha256=new_template)
    record = dict(imageSourceCommit=IMAGE_SOURCE, image=IMAGE, previousImage=OLD_IMAGE, agentImage=AGENT_IMAGE, previousAgentImage=OLD_AGENT_IMAGE,
                  servedWebManifestSha256=new_web)
    if WEB_CHANGE:
        record.update(webSourceCommit=SOURCE, builtWebManifestSha256=WEB, webSourceManifestSha256=WEB_SOURCE, previousServedWebManifestSha256=OLD_WEB)
    require(not set(RECORD_FLAGS) & set(record), 'REVIEW_RECORD_FLAGS')
    record.update(RECORD_FLAGS)
    manifest[RECORD_KEY] = record
    manifest['files'] = {n: pin(b) for n, b in sorted(files.items())}
    files['ai-deployment-manifest.json'] = canonical(manifest)
    for name, content in files.items():
        if name.endswith('.py'): compile(content, name, 'exec')
        if not name.startswith('management-web/') and name not in ('ai-deployment-manifest.json', JAR):
            require(BEFORE.encode() not in content, 'REVIEW_STALE_RUNTIME_ROOT')
    return files
