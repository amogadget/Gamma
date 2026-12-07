"""Verified versions observed from the official CLI, not guessed alias names."""
import json, os, re, tempfile, time
from pathlib import Path

ALIASES=frozenset({'default','opus','sonnet','haiku'})
VALID=re.compile(r'claude-(?:opus|sonnet|haiku|fable)-[0-9][a-z0-9-]{0,75}\Z')
MAX_AGE=7*24*3600

def valid(value):return isinstance(value,str) and VALID.fullmatch(value) is not None

def label(value):
    if not valid(value):return ''
    _,family,*parts=value.split('-')
    versions=[part for part in parts if part.isdigit() and len(part)<=2]
    return 'Claude '+family.title()+(' '+'.'.join(versions) if versions else '')

def stamp(binary):
    s=Path(binary).resolve(strict=True).stat()
    return f'{s.st_dev}:{s.st_ino}:{s.st_size}:{s.st_mtime_ns}'

def read(path):
    try:
        if path.stat().st_size>8192:return {}
        x=json.loads(path.read_text());return x if isinstance(x,dict) else {}
    except (OSError,ValueError):return {}

def get(path,alias):
    entries=read(path).get('models')
    row=entries.get(alias) if isinstance(entries,dict) else None
    if not isinstance(row,dict):return None
    at=row.get('at');value=row.get('actual')
    return value if valid(value) and isinstance(at,(int,float)) and 0<=time.time()-at<=MAX_AGE else None

def write(path,data):
    with tempfile.NamedTemporaryFile(mode='w',dir=path.parent,prefix='.claude-models-',delete=False) as f:
        json.dump(data,f);f.write('\n');name=f.name
    try:os.replace(name,path)
    finally:Path(name).unlink(missing_ok=True)

def initialize(path,binary):
    identity=stamp(binary)
    if read(path).get('binary')!=identity:write(path,{'binary':identity,'models':{}})
    return identity

def record(path,identity,alias,value):
    if alias not in ALIASES or not valid(value) or (alias!='default' and not value.startswith('claude-'+alias+'-')):return
    data=read(path)
    if data.get('binary')!=identity:return
    models=data.get('models')
    if not isinstance(models,dict):models={}
    models[alias]={'actual':value,'at':time.time()}
    write(path,{'binary':identity,'models':models})
