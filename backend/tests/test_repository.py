import asyncio
import io
import os
import re
import uuid
import zipfile
import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
os.environ['DB_PATH']='/tmp/mf-unit-tests.db'
from app.routers import repository as r


def archive(files):
    b=io.BytesIO()
    with zipfile.ZipFile(b,'w') as z:
        for path,text in files.items():z.writestr('repo-sha/'+path,text)
    return b.getvalue()


def sample():
    return r.index_archive(archive({'src/chat.py':'from app.store import save_message\n\ndef send_chat(message):\n    save_message(message)\n', 'app/store.py':'def save_message(message):\n    return message\n', 'README.md':'# A chat application\n', '.env':'API_KEY=not-a-real-secret', 'node_modules/x/a.js':'no', 'image.png':'asset', 'empty.py':'', 'src/ui.jsx':"import { send } from './client'\nexport const Chat = () => send('hello')",'src/client.js':'export function send(x) {return fetch(x)}'}),'owner','repo','a'*40)


def test_whole_source_inventory_not_readme():
    d=sample()
    assert d['coverage']['archive_entries']==9
    assert d['coverage']['indexed_files']==6
    assert d['coverage']['omitted_files']==3
    assert d['coverage']['truncated'] is False
    assert any(f['path']=='app/store.py' for f in d['files'])
    assert not any(f['path']=='.env' for f in d['files'])


def test_no_readme_required():
    d=r.index_archive(archive({'deep/service/order.py':'def checkout(order):\n    return order\n'}),'x','y','b'*40)
    assert r.retrieve(d,'checkout')[0]['path']=='deep/service/order.py'


def test_line_citations_are_exact():
    d=sample(); chunks=r.retrieve(d,'send chat save message')
    assert chunks
    for c in chunks:
        original=next(f['text'] for f in d['files'] if f['path']==c['path'])
        assert '\n'.join(original.splitlines()[c['start']-1:c['end']])==c['text']
        assert '/blob/'+d['sha']+'/' in c['url']


def test_import_edges_have_real_source_lines():
    d=sample()
    assert any(e['source']=='src/chat.py' and e['target']=='app/store.py' and e['line']==1 for e in d['edges'])
    assert any(e['source']=='src/ui.jsx' and e['target']=='src/client.js' for e in d['edges'])
    snippets=r.retrieve(d,'chat send client save message')
    g=r.evidence_graph(d,snippets)
    for e in g['edges']:
        assert any(c['path']==e['source'] and c['start']<=e['line']<=c['end'] for c in snippets)


@pytest.mark.parametrize('url',['https://github.com/x/y/extra','https://evil.com/x/y','http://github.com/x/y','https://github.com/x/y?ref=main','https://github.com@evil.com/x/y','https://github.com/x/y/tree/dev'])
def test_only_public_github_root(url):
    with pytest.raises(HTTPException):r.parse_url(url)


def test_large_test_file_is_indexed_and_searchable_to_the_end():
    text = '// ordinary test context\n' * 22000 + 'export const uniqueTailwindBoundary = "last line";\n'
    assert len(text.encode()) > 500_000
    path = 'packages/tailwindcss/src/utilities.test.ts'
    data = r.index_archive(archive({path: text}), 'x', 'y', 'b' * 40)
    assert data['files'][0]['text'] == text
    assert data['coverage']['indexed_bytes'] == len(text.encode())
    assert data['coverage']['truncated'] is False
    sources = r.retrieve(data, 'Where is uniqueTailwindBoundary?')
    assert any('uniqueTailwindBoundary' in source['text'] for source in sources)
    for source in sources:
        assert source['text'] == '\n'.join(text.splitlines()[source['start']-1:source['end']])


def test_source_over_total_budget_is_rejected(monkeypatch):
    monkeypatch.setattr(r, 'MAX_TEXT', 600_000)
    with pytest.raises(HTTPException) as ex:
        r.index_archive(archive({'huge.ts': 'a' * 600_001}), 'x', 'y', 'b' * 40)
    assert ex.value.status_code == 413


def test_combined_text_budget_still_applies(monkeypatch):
    monkeypatch.setattr(r, 'MAX_TEXT', 700_000)
    with pytest.raises(HTTPException) as ex:
        r.index_archive(archive({'one.ts': '// test\n' * 70_000, 'two.ts': '// test\n' * 20_000}), 'x', 'y', 'b' * 40)
    assert ex.value.status_code == 413


def test_unknown_terms_return_no_evidence():
    assert r.retrieve(sample(),'pterodactylquasar')==[]


def test_explicit_symbol_check_narrows_scan_without_false_missing():
    data=r.index_archive(archive({'src/handler.ts':'export function uploadDocument(file) { return file }\n',
                                   'src/store.py':'def save_message(message):\n    return message\n'}),'x','y','c'*40)
    assert r._explicit_missing(data,'Where is uploadDocument implemented?') is False
    assert r._explicit_missing(data,'Where is save_message implemented?') is False
    assert r._explicit_missing(data,'Where is missingUploadHandler implemented?') is True
    assert r._explicit_missing(data,'Where is totallyAbsentSymbol implemented?') is True


def test_build_capability_probe_is_available():
    app=FastAPI(); app.include_router(r.router)
    with TestClient(app) as client:
        response=client.post('/api/repository/build/ping')
    assert response.status_code==200
    assert response.json()=={'build':True}


def test_save_load_and_no_source_leak_in_summary():
    d=sample();r.save(d)
    assert r.load(d['id'])['files']==d['files']
    assert all('text' not in f for f in r.public(d)['files'])


def test_snapshot_load_is_memoised_for_follow_up_questions():
    d=sample();r.save(d);r._LOAD_CACHE.clear()
    first=r.load(d['id'])
    second=r.load(d['id'])
    assert second is first


def test_malformed_snapshot_id():
    with pytest.raises(HTTPException):r.load('../../anything')


def test_api_source_and_no_evidence_stream():
    app=FastAPI();app.include_router(r.router)
    with TestClient(app) as client:
        d=sample();r.save(d)
        assert client.get('/api/repository/'+d['id']).json()['coverage']['indexed_files']==6
        assert client.get('/api/repository/'+d['id']+'/file',params={'path':'app/store.py'}).json()['text'].startswith('def save_message')
        assert client.get('/api/repository/'+d['id']+'/file',params={'path':'.env'}).status_code==404
        response=client.post('/api/repository/'+d['id']+'/ask',json={'question':'pterodactylquasar'})
        assert 'could not find matching code evidence' in response.text
        assert 'event: done' in response.text


def test_provider_disabled_is_honest(monkeypatch):
    app=FastAPI();app.include_router(r.router)
    monkeypatch.setattr(r.settings,'openrouter_api_key',None)
    with TestClient(app) as client:
        d=sample();r.save(d)
        response=client.post('/api/repository/'+d['id']+'/ask',json={'question':'send chat'})
        assert 'event: sources' in response.text
        assert 'No free model key is configured' in response.text
        assert 'No paid provider was called' in response.text


def test_adjacent_windows_do_not_hide_cross_file_handler():
    text='\n'.join(['# context']*50+['def uploadDocument(file):','    return post(file)']+['# more context']*60)
    d=r.index_archive(archive({'handler.py':text}),'x','y','b'*40)
    chunks=r.retrieve(d,'How does uploadDocument call post?')
    assert any('return post(file)' in c['text'] for c in chunks)


def test_generated_builder_conversations_excluded():
    d=r.index_archive(archive({'.cloud-attachments/conversation.json':'a'*600000,'code.py':'print(1)'}),'x','y','b'*40)
    assert d['coverage']['indexed_files']==1
    assert d['omitted'][0]['reason']=='generated/dependency directory'


def test_alias_import_requires_real_configuration():
    files={'route.ts':"import { validate } from '@/lib/keys'", 'lib/keys.ts':'export function validate() {}'}
    no_config=r.index_archive(archive(files),'x','y','b'*40)
    assert not no_config['edges']
    files['tsconfig.json']='{"compilerOptions":{"baseUrl":".","paths":{"@/*":["./*"]}}}'
    configured=r.index_archive(archive(files),'x','y','b'*40)
    assert configured['edges']==[{'source':'route.ts','target':'lib/keys.ts','line':1,'kind':'import'}]


def test_explicit_absent_symbol_does_not_retrieve_generic_code():
    data=r.index_archive(archive({'main.py':'# implemented in code\ndef main(): return 1'}),'x','y','b'*40)
    assert r.retrieve(data,'Where is QZXVATeleportRabbit32789 implemented? Explain its code.')==[]
    assert r.retrieve(data,'Where is main implemented?')


def test_explicit_file_paths_anchor_cross_file_retrieval():
    files={'lib/keys.ts':'export function resolveProjectByRawKey(key) { return key }', 'lib/event-store.ts':'export function ingest(items) { return items }'}
    files.update({'route'+str(i)+'.ts':'// route events batch API key validation persistence\nexport const route = true' for i in range(30)})
    data=r.index_archive(archive(files),'x','y','b'*40)
    paths={s['path'] for s in r.retrieve(data,'Trace events batch API key validation in lib/keys.ts and persistence in lib/event-store.ts')}
    assert {'lib/keys.ts','lib/event-store.ts'}<=paths


def test_provider_citation_format_normalization():
    assert r.normalize_citations('[S1] [S2:12-20] (S3 line 12) [S4, S5]')=='[S1] [S2] ([S3] line 12) [S4], [S5]'
    assert r.normalize_citations('CSS1 abcS2 S42')=='CSS1 abcS2 [S42]'


def test_adjacent_windows_merge_into_exact_contiguous_source():
    text='\n'.join('const item'+str(i)+' = "matching";' for i in range(130))
    data=r.index_archive(archive({'main.ts':text}),'x','y','b'*40)
    sources=r.retrieve(data,'Explain matching in main.ts')
    assert len(sources)==1
    source=sources[0]
    assert source['text']=='\n'.join(text.splitlines()[source['start']-1:source['end']])
    assert source['end']==130


def test_literal_quoted_filenames_preserve_paths_and_safety():
    assert r.exclusion('"README.md"') is None
    assert r.exclusion('"docs/API.md"') is None
    assert r.exclusion('prisma/schema.prisma') is None
    assert r.exclusion('".env"')=='potential credential file (not read)'
    data=r.index_archive(archive({'"README.md"':'quoted docs','README.md':'other docs','prisma/schema.prisma':'model User { id Int @id }'}),'x','y','b'*40)
    assert {f['path'] for f in data['files']}=={'"README.md"','README.md','prisma/schema.prisma'}


def test_import_wording_finds_executable_handler_amid_ui_markup():
    from app.routers.repository import retrieve, relationships
    files = [
      {'path':'src/page.jsx','text':'\n'.join(['<button>Importing a GitHub repository</button>']*240)},
      {'path':'src/app.js','text':"async function importRepo(value) {\n const result = await api('/import', {url:value});\n return result;\n}"},
      {'path':'src/client.js','text':"export async function importFromGithub(url) { return fetch('/api/github', {body:url}); }"}
    ]
    d={'files':files,'edges':relationships(files),'url':'https://github.com/test/repo','sha':'a'*40}
    snippets=retrieve(d,'How does importing a GitHub repository work?')
    assert any('function importRepo' in c['text'] for c in snippets)

def test_identifier_acronyms_and_natural_inflections_align():
    from app.routers.repository import tokens
    assert 'import' in tokens('importing')
    assert 'api' in tokens('resolveAPIKey')
    assert 'request' in tokens('requests')


def test_spooled_archive_above_previous_25_mb_limit_is_indexed():
    import tempfile
    with tempfile.SpooledTemporaryFile(max_size=1024, mode='w+b') as source:
        with zipfile.ZipFile(source, 'w', compression=zipfile.ZIP_STORED) as z:
            z.writestr('repo-sha/assets/large.png', b'x' * 26_000_000)
            z.writestr('repo-sha/main.ts', 'export const retainedSource = true;')
        assert source.tell() > 25_000_000
        assert source.tell() < r.MAX_ZIP
        source.seek(0)
        data = r.index_archive(source, 'x', 'y', 'b' * 40)
    assert data['coverage']['truncated'] is False
    assert data['files'][0]['text'] == 'export const retainedSource = true;'
    assert data['omitted'][0]['path'] == 'assets/large.png'


def test_stream_download_accepts_exact_budget_and_rejects_overflow(monkeypatch):
    import asyncio
    monkeypatch.setattr(r, 'MAX_ZIP', 10)
    class Response:
        def __init__(self, blocks): self.blocks = blocks
        async def aiter_bytes(self, chunk_size):
            for block in self.blocks: yield block
    output = io.BytesIO()
    assert asyncio.run(r.download_archive(Response([b'12345', b'67890']), output)) == 10
    assert output.getvalue() == b'1234567890'
    output = io.BytesIO()
    with pytest.raises(HTTPException) as ex:
        asyncio.run(r.download_archive(Response([b'12345', b'678901']), output))
    assert ex.value.status_code == 413
    assert output.getvalue() == b'12345'


def test_expanded_archive_budget_still_applies(monkeypatch):
    monkeypatch.setattr(r, 'MAX_UNPACKED', 10)
    with pytest.raises(HTTPException) as ex:
        r.index_archive(archive({'main.ts': 'x' * 11}), 'x', 'y', 'b' * 40)
    assert ex.value.status_code == 413


def test_large_file_tree_counts_exclusions_without_old_20000_entry_rejection():
    files = {f'assets/icon-{i}.png': 'asset' for i in range(20_001)}
    files['src/main.ts'] = 'export const fullImport = true;'
    data = r.index_archive(archive(files), 'x', 'y', 'b' * 40)
    assert data['coverage']['archive_entries'] == 20_002
    assert data['coverage']['indexed_files'] == 1
    assert data['coverage']['omitted_files'] == 20_001
    assert data['coverage']['truncated'] is False


def test_more_than_2500_supported_files_are_preserved():
    files = {f'source/file-{i}.ts': f'export const item{i} = true;' for i in range(2_501)}
    data = r.index_archive(archive(files), 'x', 'y', 'b' * 40)
    assert len(data['files']) == 2_501


def test_archive_entry_safety_budget_is_still_enforced(monkeypatch):
    monkeypatch.setattr(r, 'MAX_ENTRIES', 2)
    with pytest.raises(HTTPException) as ex:
        r.index_archive(archive({'a.ts':'a', 'b.ts':'b', 'c.ts':'c'}), 'x', 'y', 'b' * 40)
    assert ex.value.status_code == 413


def test_compressed_snapshots_and_legacy_snapshots_are_readable():
    import json
    import time
    data = sample()
    r.save(data)
    with r.connection() as con:
        stored = con.execute('SELECT data FROM code_snapshots WHERE id=?', (data['id'],)).fetchone()[0]
        assert isinstance(stored, bytes)
        assert len(stored) < len(json.dumps(data).encode())
    assert r.load(data['id']) == data
    with r.connection() as con:
        con.execute('UPDATE code_snapshots SET data=? WHERE id=?', (json.dumps(data), data['id']))
    assert r.load(data['id']) == data


def test_documentation_and_bundle_contain_every_indexed_file():
    import json
    from app.services.repository_docs import documentation, source_bundle
    data = sample()
    texts = {f['path']: f['text'] for f in data['files']}
    doc = documentation(data, texts)
    assert data['sha'] in doc
    assert 'runtime' in doc
    for file in data['files']:
        assert file['path'] in doc
    for excluded in data['omitted']:
        assert excluded['path'] in doc
    with zipfile.ZipFile(io.BytesIO(source_bundle(data, doc, texts))) as bundle:
        assert bundle.read('DOCUMENTATION.md').decode() == doc
        assert json.loads(bundle.read('import-graph.json')) == data['edges']
        for file in data['files']:
            assert bundle.read('source/' + file['path']).decode() == file['text']
        assert 'source/.env' not in bundle.namelist()


def test_documentation_exports_are_downloadable_via_api():
    app = FastAPI(); app.include_router(r.router)
    data = sample(); r.save(data)
    with TestClient(app) as client:
        response = client.get(f"/api/repository/{data['id']}/documentation")
        assert response.status_code == 200
        assert 'attachment;' in response.headers['content-disposition']
        assert 'Complete indexed file inventory' in response.text
        response = client.get(f"/api/repository/{data['id']}/documentation?bundle=true")
        assert response.status_code == 200
        assert response.headers['content-type'] == 'application/zip'
        with zipfile.ZipFile(io.BytesIO(response.content)) as bundle:
            assert 'source/src/chat.py' in bundle.namelist()


def test_summary_does_not_decompress_source_for_saved_projects(monkeypatch):
    data = sample(); r.save(data)
    monkeypatch.setattr(r, 'load', lambda sid: (_ for _ in ()).throw(AssertionError('Full source must not be loaded')))
    summary = r.load_summary(data['id'])
    assert summary['edge_count'] == len(data['edges'])
    assert 'edges' not in summary
    assert all('text' not in file for file in summary['files'])


def test_import_reuses_same_commit_without_archive_download(monkeypatch):
    data = sample(); r.save(data)
    class Client:
        def __init__(self, **kwargs): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *args): pass
        async def get(self, *args, **kwargs):
            return http_response()
        def stream(self, *args, **kwargs): raise AssertionError('Cached commit must not download an archive')
    def http_response():
        class Response:
            status_code = 200
            def json(self): return {'sha': data['sha']}
        return Response()
    monkeypatch.setattr(r.httpx, 'AsyncClient', Client)
    app = FastAPI(); app.include_router(r.router)
    with TestClient(app) as client:
        response = client.post('/api/repository/import', json={'url': 'https://github.com/owner/repo'})
    assert response.status_code == 200
    assert response.json()['reused'] is True
    assert response.json()['id'] == data['id']
    assert response.headers['content-encoding'] == 'gzip'


def test_import_response_and_summary_carry_the_import_graph():
    data = sample(); r.save(data)
    summary = r.public(data)
    assert summary['edge_count'] == len(summary['graph']['edges'])
    # The full repo graph: one node for every indexed file, imports as edges.
    assert {n['id'] for n in summary['graph']['nodes']} == {f['path'] for f in data['files']}
    assert {n['id'] for n in summary['graph']['nodes']} >= {e['source'] for e in data['edges']}
    assert all('citations' in n for n in summary['graph']['nodes'])
    assert 'edges' not in summary


def test_legacy_cached_summary_is_upgraded_with_the_import_graph(monkeypatch):
    data = sample(); r.save(data)
    legacy = {k: v for k, v in r.public(data).items() if k != 'graph'}
    r.store_summary(data['id'], data['repository'], data['sha'], legacy)
    cached = r.cached_summary(data['repository'], data['sha'])
    assert cached is not None and 'graph' not in cached
    class Client:
        def __init__(self, **kwargs): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *args): pass
        async def get(self, *args, **kwargs):
            class Response:
                status_code = 200
                def json(self): return {'sha': data['sha']}
            return Response()
        def stream(self, *args, **kwargs): raise AssertionError('Cached commit must not download an archive')
    monkeypatch.setattr(r.httpx, 'AsyncClient', Client)
    app = FastAPI(); app.include_router(r.router)
    with TestClient(app) as client:
        response = client.post('/api/repository/import', json={'url': 'https://github.com/owner/repo'})
    assert response.status_code == 200
    assert response.json()['reused'] is True
    assert response.json()['graph']['edges'] == r.public(data)['graph']['edges']
    # The stored summary is upgraded in place, so a page reload gets the graph too.
    with TestClient(app) as client:
        reloaded = client.get('/api/repository/' + data['id']).json()
    assert reloaded['graph']['edges'] == r.public(data)['graph']['edges']


def test_expired_commits_are_not_reused():
    import time
    data = sample(); data['repository'] = 'expired/test-only'; r.save(data)
    with r.connection() as con:
        con.execute('UPDATE code_snapshots SET created=? WHERE id=?', (time.time()-86400*8, data['id']))
    assert r.cached_summary(data['repository'], data['sha']) is None


def test_chunk_windows_are_memoised_per_snapshot_files():
    d = sample()
    r._CHUNK_CACHE.clear()
    first = r.build_chunks(d['files'])
    second = r.build_chunks(d['files'])
    assert first is second
    # A different snapshot object with identical content must not share windows.
    other = sample()
    assert r.build_chunks(other['files']) is not first
    assert r.build_chunks(d['files']) is first


def _split_stream(parts):
    """Mirror of the /ask delta splitter: whole tokens only, IDs never cut."""
    answer = ''; pending = ''
    for text in parts:
        pending += text
        cut = max(pending.rfind(' '), pending.rfind('\n'), pending.rfind('\t'))
        if cut >= 0:
            ready, pending = pending[:cut + 1], pending[cut + 1:]
        elif len(pending) < 200:
            ready = ''
        else:
            ready, pending = pending, ''
        hold = re.search(r'\[?S(?:\d+|$)(?::?\d*-?\d*)?$', ready)
        if hold:
            ready, pending = ready[:hold.start()], ready[hold.start():] + pending
        answer += ready
    return answer + pending


def test_source_id_split_across_deltas_is_never_cut():
    parts = ['The ', 'handler ', 'is ', 'in [S', '1] ', 'and ', 'also [', 'S2:1', '0-1', '2] end']
    answer = _split_stream(parts)
    assert '[S1]' in answer and '[S2:10-12]' in answer
    assert _split_stream(['no space before', ' [S', '3] now']) == 'no space before [S3] now'


def test_retrieval_reuses_windows_for_follow_up_questions(monkeypatch):
    data = sample()
    r._CHUNK_CACHE.clear()
    r._INDEX_CACHE.clear()
    calls = []
    token_calls = []
    real = r.build_chunks
    real_tokens = r.tokens

    def counting(files):
        calls.append(1)
        return real(files)

    def counting_tokens(text):
        token_calls.append(1)
        return real_tokens(text)

    monkeypatch.setattr(r, 'build_chunks', counting)
    monkeypatch.setattr(r, 'tokens', counting_tokens)
    r.retrieve(data, 'send chat')
    first = len(token_calls)
    r.retrieve(data, 'save message')
    # The windows and the tokenised index are built once per snapshot, not once
    # per question. The second retrieval only tokenises the new question itself.
    assert len(calls) == 1
    assert len(token_calls) - first == 1
    monkeypatch.setattr(r, 'build_chunks', real)
    monkeypatch.setattr(r, 'tokens', real_tokens)
    assert r._CHUNK_CACHE and list(r._CHUNK_CACHE.values())[-1][1]
    assert all('id' not in chunk for chunk in list(r._CHUNK_CACHE.values())[-1][1])


PR_PATCH = """diff --git a/src/upload.py b/src/upload.py
index 1111111..2222222 100644
--- a/src/upload.py
+++ b/src/upload.py
@@ -1,3 +1,6 @@
 from app.store import save_message
 
+def upload_document(stream):
+    return save_message(stream)
+
 def existing(): return 1
diff --git a/src/gone.js b/src/gone.js
--- a/src/gone.js
+++ /dev/null
@@ -1,2 +0,0 @@
-import x from './x'
-export default x
diff --git a/assets/logo.png b/assets/logo.png
new file mode 100644
Binary files /dev/null and b/assets/logo.png differ
"""


def test_pull_request_urls_are_strict():
    assert r.parse_pr_url('https://github.com/owner/repo/pull/12') == ('owner', 'repo', 12)
    assert r.parse_pr_url('https://github.com/owner/repo/pull/12.diff') == ('owner', 'repo', 12)
    for bad in [
        'https://github.com/owner/repo/pull/0',
        'https://github.com/owner/repo/pulls/12',
        'https://github.com/owner/repo/pull/12/files',
        'https://github.com/owner/repo/issues/12',
        'http://github.com/owner/repo/pull/12',
        'https://evil.com/owner/repo/pull/12',
        'https://github.com/../repo/pull/12',
        'https://github.com/owner/repo/pull/12?x=1',
    ]:
        with pytest.raises(HTTPException):
            r.parse_pr_url(bad)


def test_diff_parsing_counts_and_kinds():
    files = r.diff_files(PR_PATCH)
    assert [f['path'] for f in files] == ['src/upload.py', 'src/gone.js', 'assets/logo.png']
    added, deleted, binary = files
    assert added['kind'] == 'modified' and added['added'] == 3 and added['removed'] == 0
    assert deleted['kind'] == 'deleted'
    assert binary.get('binary') is True


def test_review_clusters_and_novel_symbols_without_fabrication():
    data = r.index_archive(archive({'src/upload.py': 'from app.store import save_message\n\ndef existing(): return 1\n',
                                    'src/gone.js': "import x from './x'\n",
                                    'app/store.py': 'def save_message(m):\n    return m\n',
                                    'src/other.py': 'from src.upload import upload_document\n'}), 'o', 'r', 'c' * 40)
    clusters = r.review_clusters(r.diff_files(PR_PATCH))
    snippets = r.review_retrieval_stored(data, clusters)
    assert all(s['path'] != 'src/upload.py' for s in snippets)
    assert 'upload_document' in clusters[0]['symbols']
    # upload_document is used by src/other.py, so it must NOT be flagged as novel.
    assert 'upload_document' not in clusters[0]['novel']
    checks = r.review_checks(clusters, snippets)
    assert any(c['path'] == 'src/gone.js' and 'deleted' in c['text'] for c in checks)
    assert any(c['path'] == 'assets/logo.png' and 'Binary' in c['text'] for c in checks)
    entries = r.review_entries(clusters)
    assert [e['id'] for e in entries] == ['D1', 'D2', 'D3']
    assert entries[0]['added_code'].startswith('def upload_document')
    # Only changed lines are sent to the model, never whole unchanged files.
    assert all(line[:1] in {'+', '-', '@', ' ', '\\'} for line in entries[0]['added_code'].splitlines()[1:])
    assert 'existing(): return 1' not in entries[0]['added_code']


def test_review_summary_counts_root_test_files():
    summary = r.review_summary([
        {'path': 'test.js', 'kind': 'modified', 'added': 1, 'removed': 0},
        {'path': 'tests/unit/app.py', 'kind': 'added', 'added': 4, 'removed': 0},
        {'path': 'src/app.test.ts', 'kind': 'modified', 'added': 2, 'removed': 1},
        {'path': 'src/latest.js', 'kind': 'modified', 'added': 1, 'removed': 1},
    ])
    assert summary['tests_touched'] == 3
    assert summary['files'] == 4 and summary['added'] == 8 and summary['removed'] == 2
    assert summary['kinds'] == {'added': 1, 'modified': 3, 'deleted': 0}


def test_pr_endpoint_with_github_mocked(monkeypatch):
    data = sample(); r.save(data)
    monkeypatch.setattr(r.settings, 'openrouter_api_key', None)

    class Client:
        def __init__(self, **kwargs): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *args): pass
        def stream(self, *args, **kwargs):
            outer = self
            class Ctx:
                async def __aenter__(self):
                    class Response:
                        status_code = 200
                        async def aiter_text(self):
                            yield PR_PATCH
                    return Response()
                async def __aexit__(self, *args): return False
            return Ctx()
    monkeypatch.setattr(r.httpx, 'AsyncClient', Client)
    app = FastAPI(); app.include_router(r.router)
    with TestClient(app) as client:
        response = client.post(f"/api/repository/{data['id']}/pull-request",
                               json={'url': 'https://github.com/owner/repo/pull/7', 'question_key': 'review'})
        assert response.status_code == 200
        text = response.text
        assert 'event: pr_files' in text
        assert 'event: review_checks' in text
        assert 'event: pr_summary' in text
        assert 'No free model key is configured' in text
        assert 'event: review\n' not in text


def test_pr_endpoint_online_snapshot_completes_the_stream(monkeypatch):
    # Metadata-only snapshots (the online import path) review through
    # retrieve_online, whose raw windows carry no 'id' until with_ids attaches
    # them. evidence_graph and the sources event key on 'id', so losing it
    # killed the stream right after review_checks. No stored text here.
    data = sample()
    for f in data['files']: f.pop('text', None)
    r.save(data)
    monkeypatch.setattr(r.settings, 'openrouter_api_key', None)

    async def fake_online(data, question, limit=12):
        return [{'path': 'app/store.py', 'start': 1, 'end': 3,
                 'text': 'def save_message(message):\n    return message\n'}]
    monkeypatch.setattr(r, 'retrieve_online', fake_online)

    async def fake_novel(client, owner, repo, data, cluster):
        return []
    monkeypatch.setattr(r, '_novel_symbols', fake_novel)

    class Client:
        def __init__(self, **kwargs): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *args): pass
        def stream(self, *args, **kwargs):
            class Ctx:
                async def __aenter__(self):
                    class Response:
                        status_code = 200
                        async def aiter_text(self):
                            yield PR_PATCH
                    return Response()
                async def __aexit__(self, *args): return False
            return Ctx()
    monkeypatch.setattr(r.httpx, 'AsyncClient', Client)
    app = FastAPI(); app.include_router(r.router)
    with TestClient(app) as client:
        text = client.post(f"/api/repository/{data['id']}/pull-request",
                           json={'url': 'https://github.com/owner/repo/pull/7', 'question_key': 'review'}).text
    assert 'event: sources' in text
    assert '"id": "S1"' in text    # sources event carried numbered citations
    assert 'event: pr_summary' in text   # graph and summary were reached
    assert 'No free model key is configured' in text


def test_pr_endpoint_reports_bad_pr_without_model(monkeypatch):
    data = sample(); r.save(data)
    class Client:
        def __init__(self, **kwargs): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *args): pass
        def stream(self, *args, **kwargs):
            class Ctx:
                async def __aenter__(self):
                    class Response: status_code = 404
                    return Response()
                async def __aexit__(self, *args): return False
            return Ctx()
    monkeypatch.setattr(r.httpx, 'AsyncClient', Client)
    app = FastAPI(); app.include_router(r.router)
    with TestClient(app) as client:
        body = client.post(f"/api/repository/{data['id']}/pull-request", json={'url': 'https://github.com/owner/repo/pull/99'}).text
    assert 'not found' in body and 'Private repositories are not supported' in body


def test_model_payload_cannot_override_model_and_cites_diff_entries():
    data = sample()
    snippets = r.retrieve(data, 'send chat')
    p = r.model_payload('q', snippets)
    assert p['model'] == 'openrouter/free'
    assert p['stream'] is True
    prompt = r.review_prompt('risk', r.review_clusters(r.diff_files(PR_PATCH)), 'o/r', 'd' * 40)
    assert 'D1' in prompt and 'most likely to break' in prompt and 'o/r at commit dddddddd' in prompt


def test_grounded_answers_start_in_plain_language_then_technical_detail():
    data = sample()
    snippets = r.retrieve(data, 'send chat')
    system = r.model_payload('q', snippets)['messages'][0]['content']
    assert 'curious beginner' in system
    assert '1-3 short sentences' in system and 'without jargon' in system
    assert '### In the code' in system
    assert 'Every factual claim' in system and '[S1]' in system
    assert 'only a test' in system


def test_build_intent_only_fires_for_build_questions():
    assert r.build_intent('How do I build a login route?')
    assert r.build_intent('How would I implement drag and drop uploads?')
    assert r.build_intent('What would I need to build webhooks from scratch?')
    assert r.build_intent('What does send_chat do?') == ''
    assert r.build_intent('Where is save_message implemented?') == ''
    assert r.build_intent('How do I add support for number strings?') == 'number strings'
    assert r.build_intent('How would I implement drag and drop uploads?') == 'drag uploads'


def build_sample():
    files = {
        'app/store.py': 'def save_message(message):\n    return message\n',
        'src/chat.py': 'from app.store import save_message\n\ndef send_chat(message):\n    return save_message(message)\n',
        'src/client.js': 'export function send(x) { return fetch(x) }\n',
        'src/ui.jsx': "import { send } from './client'\nexport const Chat = () => send('hello')\n",
        'README.md': '# A chat application with save_message and send_chat\n',
    }
    return r.index_archive(archive(files), 'o', 'r', 'd' * 40)


def test_build_plan_orders_by_imports_and_skips_docs():
    data = build_sample()
    contract = r.build_contract(data, 'How do I build a feature where chat sends a message to the store?')
    assert contract['ok'] is True
    paths = [s['path'] for s in contract['steps']]
    assert 'README.md' not in paths
    # The store is imported by the chat module, so it must come first.
    assert paths.index('app/store.py') < paths.index('src/chat.py')
    chat = next(s for s in contract['steps'] if s['path'] == 'src/chat.py')
    assert 'send_chat' in chat['declarations']
    assert chat['imports'] == ['app/store.py']
    assert chat['wiring'] == ['app/store.py']


def test_build_excerpts_are_exact_whole_lines():
    data = build_sample()
    contract = r.build_contract(data, 'How do I build a chat send flow?')
    originals = {f['path']: f['text'] for f in data['files']}
    for step in contract['steps']:
        start, end = step['anchor']
        assert step['excerpt'] == '\n'.join(originals[step['path']].splitlines()[start - 1:end])
    entries = r.blueprint_entries(data, contract['steps'])
    assert [e['id'] for e in entries][:2] == ['S1', 'S2']
    assert all('/blob/' + data['sha'] + '/' in e['url'] for e in entries)


def test_build_refuses_when_the_feature_is_absent():
    data = build_sample()
    contract = r.build_contract(data, 'How do I build QZXVATeleportRabbit32789?')
    assert contract['ok'] is False and contract['reason'] == 'insufficient_source'


def test_build_sections_keep_the_requested_order():
    text = '### What you are building\nOne line.\n### Steps\n**Step 1** [S1]\n### Code\n```py\nx = 1\n```\n### Gaps\n- none shown'
    sections = r.build_sections(text)
    assert [s['title'] for s in sections] == ['What you are building', 'Steps', 'Code', 'Gaps']
    assert 'x = 1' in sections[2]['body']


def test_build_endpoint_without_model_still_returns_the_plan(monkeypatch):
    data = build_sample(); r.save(data)
    monkeypatch.setattr(r.settings, 'openrouter_api_key', None)
    app = FastAPI(); app.include_router(r.router)
    with TestClient(app) as client:
        text = client.post(f"/api/repository/{data['id']}/build",
                           json={'question': 'How do I build a chat send flow?'}).text
    assert 'event: build_plan' in text
    assert 'event: sources' in text
    assert 'No free model key is configured' in text
    assert 'event: blueprint' not in text


def test_build_endpoint_rejects_non_build_questions(monkeypatch):
    data = sample(); r.save(data)
    app = FastAPI(); app.include_router(r.router)
    with TestClient(app) as client:
        text = client.post(f"/api/repository/{data['id']}/build", json={'question': 'What does chat do?'}).text
    assert 'explicit build questions' in text


# ── Online, on-demand import and retrieval ─────────────────────────────────
# The snapshot is metadata-only; file text is fetched from raw.githubusercontent.com
# per request and cached on disk. Nothing bulk-downloads the repository.

ONLINE_FILES = {
    'src/chat.py': 'from app.store import save_message\n\ndef send_chat(message):\n    return save_message(message)\n',
    'app/store.py': 'def save_message(message):\n    return message\n',
    'README.md': '# A chat application\n',
    '.env': 'API_KEY=not-a-real-secret',
}
ONLINE_TREE = [{'path': p, 'type': 'blob', 'size': len(t.encode())} for p, t in ONLINE_FILES.items()]


def online_snapshot():
    """A metadata-only snapshot: paths and sizes, no stored text, no edges."""
    files = [{'path': p, 'lines': 0, 'bytes': len(t.encode()), 'language': p.rsplit('.', 1)[-1]} for p, t in ONLINE_FILES.items() if p != '.env']
    files = [f for f in files if r.exclusion(f['path']) is None]
    return {'id': str(uuid.uuid4()), 'repository': 'owner/repo', 'sha': 'a' * 40,
            'url': 'https://github.com/owner/repo', 'files': files, 'omitted': [], 'edges': [],
            'coverage': {'indexed_files': len(files), 'indexed_bytes': sum(f['bytes'] for f in files)}}


class RawResponse:
    def __init__(self, status_code, text=''):
        self.status_code = status_code
        self.content = text.encode('utf-8')
    def json(self): return {'items': []}


class OnlineClient:
    """Serves tree listings, code search and raw file text from ONLINE_FILES."""
    def __init__(self, **kwargs): self.fetched = []
    async def __aenter__(self): return self
    async def __aexit__(self, *args): return False
    async def get(self, url, params=None, headers=None):
        if url.endswith('/git/trees/' + 'a' * 40):
            return JsonResponse(200, {'tree': ONLINE_TREE, 'truncated': False})
        if 'search/code' in url:
            return JsonResponse(200, {'items': [{'path': p} for p in ONLINE_FILES if p in ('src/chat.py', 'app/store.py')]})
        for path, text in ONLINE_FILES.items():
            if url.endswith('/' + 'a' * 40 + '/' + path):
                self.fetched.append(path)
                return RawResponse(200, text)
        return RawResponse(404, '')


class JsonResponse:
    def __init__(self, status_code, body): self.status_code = status_code; self._body = body
    def json(self): return self._body


def test_list_tree_stores_metadata_only_without_text():
    async def run():
        client = OnlineClient()
        data = await r.list_tree(client, 'owner', 'repo', 'a' * 40)
        return data
    data = asyncio.run(run())
    assert {f['path'] for f in data['files']} == {'src/chat.py', 'app/store.py', 'README.md'}
    assert all('text' not in f for f in data['files'])
    assert data['edges'] == []
    assert data['coverage']['indexed_files'] == 3
    assert '.env' not in {f['path'] for f in data['files']}


def test_online_import_produces_a_metadata_summary_with_no_source(monkeypatch):
    monkeypatch.setattr(r, '_remember_snapshot', lambda sid, data: None)
    async def run():
        data = await r.list_tree(OnlineClient(), 'owner', 'repo', 'a' * 40)
        return r.public(data)
    summary = asyncio.run(run())
    assert all('text' not in f for f in summary['files'])
    assert 'graph' in summary and {n['id'] for n in summary['graph']['nodes']} == {'src/chat.py', 'app/store.py', 'README.md'}


def test_file_text_is_fetched_online_then_served_from_cache(monkeypatch):
    data = online_snapshot(); r.save(data)
    client = OnlineClient()
    monkeypatch.setattr(r.httpx, 'AsyncClient', lambda **kw: client)
    app = FastAPI(); app.include_router(r.router)
    with TestClient(app) as http:
        first = http.get(f"/api/repository/{data['id']}/file", params={'path': 'app/store.py'}).json()
        assert first['text'].startswith('def save_message')
        assert client.fetched.count('app/store.py') == 1
        second = http.get(f"/api/repository/{data['id']}/file", params={'path': 'app/store.py'}).json()
    assert second['text'] == first['text']
    # The second request is served from the disk cache, not re-downloaded.
    assert client.fetched.count('app/store.py') == 1
    r.clear_file_cache(data['id'])


def test_opening_a_file_records_its_import_edges(monkeypatch):
    data = online_snapshot(); r.save(data)
    client = OnlineClient()
    monkeypatch.setattr(r.httpx, 'AsyncClient', lambda **kw: client)
    app = FastAPI(); app.include_router(r.router)
    with TestClient(app) as http:
        http.get(f"/api/repository/{data['id']}/file", params={'path': 'src/chat.py'})
    # The map grows as files are opened: the edge is folded in and the stored
    # summary (what a page reload reads) is refreshed with it.
    edges = r.load_summary(data['id'])['graph']['edges']
    assert any(e['source'] == 'src/chat.py' and e['target'] == 'app/store.py' for e in edges)
    r.clear_file_cache(data['id'])


def test_online_retrieval_grounds_a_question_without_stored_text(monkeypatch):
    data = online_snapshot()
    async def run():
        client = OnlineClient()
        monkeypatch.setattr(r.httpx, 'AsyncClient', lambda **kw: client)
        return await r.retrieve_online(data, 'how does send_chat save a message?', limit=5)
    snippets = asyncio.run(run())
    assert any(s['path'] == 'src/chat.py' and 'save_message' in s['text'] for s in snippets)
    assert all('/blob/' + data['sha'] + '/' in s['url'] for s in r.with_ids(data, snippets))
    r.clear_file_cache(data['id'])


def test_stored_text_snapshots_never_hit_the_network(monkeypatch):
    data = sample(); r.save(data)
    def explode(**kwargs): raise AssertionError('Stored-text snapshots must not fetch online')
    monkeypatch.setattr(r.httpx, 'AsyncClient', explode)
    app = FastAPI(); app.include_router(r.router)
    with TestClient(app) as http:
        assert http.get(f"/api/repository/{data['id']}/file", params={'path': 'app/store.py'}).json()['text'].startswith('def save_message')
        assert 'event: sources' in http.post(f"/api/repository/{data['id']}/ask", json={'question': 'send chat'}).text
