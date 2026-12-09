import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import extension from '../extension.ts';
import { Feed, messageUpdate } from '../delta.js';

test('export only visible message text; bound and sanitize the terminal feed', () => {
  assert.equal(messageUpdate({ role: 'toolResult', content: 'secret' }, 'a'), undefined);
  assert.deepEqual(messageUpdate({ role: 'assistant', content: [{type:'thinking', thinking:'secret'}, {type:'text', text:'ok', internal:'x'}] }, 'b').content, [{type:'text', text:'ok'}]);
  const f = new Feed();
  f.apply({type:'item', item:{kind:'user_message', id:'a', author:{name:'\x1b[31mAda'}, content:{text:'hello'}}});
  f.apply({type:'item.append', id:'a', text:' world'});
  assert.deepEqual(f.lines(), ['Ada: hello world']);
  f.apply({type:'remove', id:'a'}); assert.deepEqual(f.lines(), []);
});

test('share, join, write, watch and leave through a substitute CLI', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'delta-pi-test-')), path = process.env.PATH;
  t.after(async () => { process.env.PATH = path; await rm(dir, {recursive:true, force:true}); });
  process.env.PATH = `${dir}:${path}`;
  await writeFile(join(dir,'delta'), `#!/usr/bin/env node
const fs=require('node:fs'), args=process.argv.slice(2), id=args[args.indexOf('--external-id')+1], out=x=>console.log(JSON.stringify(x));
if(args.includes('--source') && !args.includes('pi'))process.exit(1);
switch(args[1]){
 case 'create':out({operation:'created',thread_id:'t'});break;
 case 'invite':out({operation:'invited',url:'https://delta.dev/join/test',results:[{email:args[3],status:'invited'}]});break;
 case 'status':out({operation:'status',access:{state:'granted'},producer:{source:'pi',external_id:id,next_sequence:1}});break;
 case 'watch':out({type:'live'});out({type:'item',item:{id:'a',kind:'user_message',author:{name:'Ada'},content:{text:'Shared'}}});setInterval(()=>{},10000);break;
 case 'append':const r=JSON.parse(fs.readFileSync(0,'utf8'));fs.appendFileSync(${JSON.stringify(join(dir,'log'))},JSON.stringify(r)+'\\n');out({operation:'appended',disposition:'recorded',sequence:r.sequence,next_sequence:r.sequence+1});break;
 default:process.exit(1);
}`, {mode:0o755});
  const cmds={}, events={}, notices=[]; let widget;
  const ctx={hasUI:true,ui:{confirm:async()=>true,setStatus(){},setWidget:(_k,v)=>widget=v,notify:v=>notices.push(v)}};
  extension({registerCommand:(k,v)=>cmds[k]=v.handler,on:(k,v)=>events[k]=v});
  t.after(()=>events.session_shutdown({},ctx));
  for(const [cmd,arg] of [['delta-share','ada@example.org'],['delta-join','https://delta.dev/join/test']]) {
    await cmds[cmd](arg,ctx);
    for(let i=0;i<100 && !widget?.includes('Ada: Shared');i++) await sleep(20);
    assert.ok(widget?.includes('Ada: Shared'), notices.join('\n'));
    await events.message_end({message:{role:'user',content:'hi'}},ctx);
    await cmds['delta-leave']('',ctx);
    await events.message_end({message:{role:'user',content:'private'}},ctx);
  }
  const records=(await readFile(join(dir,'log'),'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(records.map(r=>[r.sequence,r.update.content[0].text]),[[1,'hi'],[1,'hi']]);
});
