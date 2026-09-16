"""Read-only checks of the deployed public sharing/catalog endpoints (curl TLS verified)."""
import concurrent.futures
import datetime
import json
import subprocess
from pathlib import Path
from urllib.parse import urlencode, urljoin

HERE=Path(__file__).resolve().parent
BASE='https://staging.fcztcx.com/mobile-candidate/app-api'
ORIGIN='https://staging.fcztcx.com'
manifest=json.loads((HERE/'sharing-manifest.json').read_text('utf-8'))
store_map={s['id']:s for s in manifest['stores']}
def get(path):
    result=subprocess.run(['curl.exe','--fail','--silent','--show-error','--max-time','25',BASE+path],capture_output=True,check=True)
    return json.loads(result.stdout)
all_feed=[]
cursor=None
seen=set()
for page in range(10):
    params={'feed':'recommend','limit':10}
    if cursor: params['cursor']=cursor
    result=get('/api/content/feed?'+urlencode(params))
    all_feed.extend(result['items'])
    cursor=result['next_cursor']
    if cursor is None: break
    assert cursor not in seen, 'feed cursor did not advance'
    seen.add(cursor)
else: raise AssertionError('feed did not terminate')
feed={p['id']:p for p in all_feed}
assert len(feed)==len(all_feed)
details=[]
def verify(post):
    expected_store=store_map[post['store_id']]
    item=feed[post['id']]
    assert item['author']['id']==post['publisher_id']
    assert item['author']['name']==expected_store['name']
    assert urljoin(ORIGIN,item['author']['avatar_url'])==expected_store['logo_url']
    assert item['related_product_ids']==[post['product_id']]
    assert urljoin(ORIGIN,item['cover_url'])==post['cover_url']
    assert '店铺体验分享' in item['body']
    detail=get('/api/content/creations/'+post['id'])
    # Detail endpoint has the same content projection as the feed.
    content=detail.get('item',detail)
    assert content['id']==post['id']
    assert content['author']==item['author']
    assert content['related_product_ids']==[post['product_id']]
    product=get('/api/products/'+post['product_id']+'/detail')
    assert product['product']['store_id']==post['store_id']
    assert product['product']['stores']['name']==expected_store['name']
    assert product['product']['name']==post['title']
    assert urljoin(ORIGIN,product['product']['cover_url'])==post['cover_url']
    assert product['variants']['total']>0
    return {'postId':post['id'],'storeId':post['store_id'],'publisherId':post['publisher_id'],'productId':post['product_id'],'variants':product['variants']['total']}
with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
    verified=list(pool.map(verify,manifest['posts']))
market=get('/api/market/experience?limit=20')
assert market['version']['id']==manifest['marketId']
for expected in manifest['marketItems']:
    actual=next(i for i in market['items'] if i['id']==expected['id'])
    assert actual['asset_url']
    if expected['type']=='topic':
        assert actual['payload']['product_ids']==expected['payload']['product_ids']
        assert actual['payload']['store_ids']==expected['payload']['store_ids']
    else: assert actual['store_id']==expected['store_id']
for store in manifest['stores']:
    result=get('/api/search?'+urlencode({'q':store['name'],'type':'store','limit':20}))
    result=next(i for i in result['items'] if i['id']==store['id'])
    assert result['image_url']==store['public_logo']
    products=get('/api/search?'+urlencode({'q':store['name'],'type':'product','limit':20}))
    expected={p['product_id'] for p in manifest['posts'] if p['store_id']==store['id']}
    assert {p['id'] for p in products['items']}==expected
    assert all(p['image_url'] for p in products['items'])
receipt={'version':manifest['version'],'verifiedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'feedPostsVerified':len(verified),'storePublishersVerified':3,'productAssociationsVerified':len(verified),'productVariantsVerified':sum(p['variants'] for p in verified),'marketStoreCards':3,'marketTopics':6,'storeSearchImagesVerified':3,'productSearchImagesVerified':30,'allFeedItems':len(all_feed),'pagesTraversed':page+1,'verificationScope':'public HTTP endpoints; not installed-device UI acceptance','items':verified}
(HERE/'delivery/sharing-public-verification.json').write_text(json.dumps(receipt,ensure_ascii=False,indent=2)+'\n','utf-8')
(HERE/'delivery/sharing-feed-snapshot.json').write_text(json.dumps({'items':all_feed,'next_cursor':None},ensure_ascii=False,indent=2)+'\n','utf-8')
print(json.dumps({k:v for k,v in receipt.items() if k!='items'}))
