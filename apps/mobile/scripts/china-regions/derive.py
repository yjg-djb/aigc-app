"""Derive the APP's bundled province / city / district picker data from china-division 2.7.0 dist/pca-code.json
(modood/Administrative-divisions-of-China, National Bureau of Statistics divisions; package license MIT, repository
LICENSE WTFPL). Names only (the server stores address text). Municipalities' "市辖区"/"县" become the municipality.

Usage: python -I derive.py <downloaded pca-code.json> <output json>
"""
import hashlib
import json
import sys

SOURCE_SHA256 = '83b7536f853ad16beb4d37b92890a3fd7bb9d33d4f37e7c8885fb948749a9bc4'
MUNICIPALITY_PARTS = {'市辖区', '县'}


def derive(raw: bytes):
    if hashlib.sha256(raw).hexdigest() != SOURCE_SHA256: raise SystemExit('SOURCE_CHANGED')
    provinces = []
    for province in json.loads(raw):
        cities = province['children']
        if cities and all(city['name'] in MUNICIPALITY_PARTS for city in cities):
            cities = [{'name': province['name'], 'children': [d for city in cities for d in city.get('children', [])]}]
        out = [[city['name'], [d['name'] for d in city.get('children', [])]] for city in cities]
        if not out or any(not districts for _, districts in out): raise SystemExit('EMPTY_REGION ' + province['name'])
        provinces.append([province['name'], out])
    if len(provinces) != 31: raise SystemExit('PROVINCE_COUNT')
    return provinces


if __name__ == '__main__':
    data = derive(open(sys.argv[1], 'rb').read())
    text = json.dumps(data, ensure_ascii=False, separators=(',', ':'))
    open(sys.argv[2], 'w', encoding='utf-8', newline='\n').write(text + '\n')
    print(json.dumps({'provinces': len(data), 'cities': sum(len(p[1]) for p in data), 'districts': sum(len(c[1]) for p in data for c in p[1]),
                      'bytes': len(text.encode()), 'sha256': hashlib.sha256((text + '\n').encode()).hexdigest()}))
