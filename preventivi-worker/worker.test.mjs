import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorker } from './worker.mjs';

const origin = city => `https://imbianchini${city}.it`;
const base = 'https://worker.example';
const payload = {
  requestId:'5cb54170-575a-412b-9ddb-adab72117cb0', page:'/', privacy:true,
  name:'Test Richiesta', email:'tester@example.com', phone:'', zone:'Centro',
  message:'Richiesta sintetica di test.', token:'token',
};
const env = {
  ENABLED:'true', TURNSTILE_SITE_KEY:'public', TURNSTILE_SECRET_KEY:'test-secret',
  RESEND_API_KEY:'test-only', FROM_EMAIL:'preventivi@example.com',
  PADOVA_TO:'padova@example.com', TRENTO_TO:'trento@example.com',
  FORM_RATE_LIMITER:{limit:async()=>({success:true})},
};
const res = (data,status=200) => Response.json(data,{status});
function fixture(options={}) {
  const calls = [];
  const worker = createWorker(async (url, init) => {
    calls.push({url, data:JSON.parse(init.body), headers:init.headers});
    if (url.includes('siteverify')) return res({success:true, hostname:'imbianchinipadova.it', action:'preventivo', ...options.challenge});
    assert.equal(url,'https://api.resend.com/emails', 'no analytics or customer auto-reply calls');
    return res(options.mailBody ?? {id:'provider-test-id'},options.mailStatus ?? 200);
  });
  const req = (url='/preventivo', options={}) => worker.fetch(new Request(base+url,{
    method:options.method ?? 'POST',
    headers:{origin:options.origin ?? origin('padova'), 'content-type':'application/json', 'CF-Connecting-IP':'192.0.2.1'},
    body:(options.method && options.method!=='POST') ? undefined : JSON.stringify(options.payload ?? payload),
  }), options.env ?? env);
  return { calls, req };
}
test('Padova accepts only provider-confirmed email and uses fixed recipient and Reply-To',async()=>{
  const {req,calls}=fixture();
  const r=await req('/preventivo',{payload:{...payload,page:'/contatti/', to:'attacker@example.com'}});
  assert.equal(r.status,200); assert.deepEqual(await r.json(),{ok:true});
  assert.equal(r.headers.get('access-control-allow-origin'),origin('padova'));
  assert.equal(calls.length,2);
  assert.deepEqual(calls[1].data.to,['padova@example.com']);
  assert.equal(calls[1].data.reply_to,payload.email);
  assert.equal(calls[1].headers['idempotency-key'],'preventivo-padova-'+payload.requestId);
  assert.ok(calls[1].data.tags.some(x=>x.name==='channel'&&x.value==='preventivo_v2'));
});
test('Trento telephone only uses the other fixed office without Reply-To',async()=>{
  const {req,calls}=fixture({challenge:{hostname:'imbianchinitrento.it'}});
  const r=await req('/preventivo',{origin:origin('trento'),payload:{...payload,email:'',phone:'+39 0123456'}});
  assert.equal(r.status,200); assert.deepEqual(calls[1].data.to,['trento@example.com']);
  assert.equal(calls[1].data.reply_to,undefined);
});
test('blocks unapproved origins, wrong challenge hostname/action and fake success',async()=>{
  for(const [f,o,status,count] of [
    [{},{origin:'https://example.net'},403,0],
    [{challenge:{hostname:'imbianchinitrento.it'}},{},400,1],
    [{challenge:{action:'login'}},{},400,1],
    [{mailStatus:422},{},502,2],
    [{mailBody:{}},{},502,2],
  ]) {
    const {req,calls}=fixture(f);
    const r=await req('/preventivo',o);
    assert.equal(r.status,status);assert.equal(calls.length,count);assert.equal((await r.json()).ok,false);
  }
});
test('disabled by default, oversized, invalid, rate-limited requests never reach provider',async()=>{
  for(const [o,status] of [
    [{env:{...env,ENABLED:'false'}},503],
    [{payload:{...payload,message:'x'.repeat(9000)}},413],
    [{payload:{...payload,phone:'',email:''}},400],
    [{payload:{...payload,zone:'x\r\nBcc: spam'}},400],
    [{env:{...env,FORM_RATE_LIMITER:{limit:async()=>({success:false})}}},429],
  ]) {
    const {req,calls}=fixture();assert.equal((await req('/preventivo',o)).status,status);
    assert.equal(calls.length,0);
  }
});
test('config only returns the public site key',async()=>{
  const {req,calls}=fixture();const r=await req('/config',{method:'GET'});
  assert.deepEqual(await r.json(),{ok:true,siteKey:'public'});
  assert.equal(calls.length,0);
});
