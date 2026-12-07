import json,time
from gamma.local_agents import claude_model_versions as m
from gamma.local_agents.claude_private import parse_reply

def test_real_reported_versions_and_invalidation(tmp_path):
    b=tmp_path/'cli';b.write_text('one');p=tmp_path/'versions'; stamp=m.initialize(p,b)
    m.record(p,stamp,'opus','claude-opus-5-5')
    assert m.get(p,'opus')=='claude-opus-5-5'
    assert m.label(m.get(p,'opus'))=='Claude Opus 5.5'
    assert m.label('claude-haiku-4-5-20251001')=='Claude Haiku 4.5'
    m.record(p,stamp,'opus','claude-sonnet-5-5');assert m.get(p,'opus')=='claude-opus-5-5'
    version=m.read(p);version['models']['opus']['at']=time.time()-m.MAX_AGE-1;m.write(p,version);assert m.get(p,'opus') is None
    b.write_text('different binary');m.initialize(p,b);assert m.read(p)['models']=={}

def test_final_success_records_the_actual_assistant_model():
    items=[{'type':'system','subtype':'init','model':'claude-opus-5-5'},
           {'type':'assistant','message':{'model':'claude-sonnet-5-5','content':[]}},
           {'type':'result','subtype':'success','result':'ok'}]
    assert parse_reply(map(json.dumps,items))['resolved_model']=='claude-sonnet-5-5'
