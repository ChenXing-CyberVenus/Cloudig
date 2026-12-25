import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {Readable} from "node:stream";
import type {JsonObject} from "../../../src/core/contracts/types.mts";
import {encodeRecord, validateRecord} from "../../../src/core/records/index.mts";
import {prepareRecordEncoding, RECORD_ENCODING_LIMITS} from "../../../src/core/records/encoding.mts";
import {messageDefinitions, messageRange} from "../../../src/core/records/sequence.mts";
import {projectRecordForReading, type RecordPresentation} from "../../../src/core/records/presentation.mts";
import {completeExtension} from "../../../src/adapters/library-data/record-parser-commit.mts";
import {readingOccurrences,selectedSequence} from "../../../src/core/records/reading-sequence.mts";
import {orderMessages} from "../../../src/app/parser/message-order.mts";
import {locateConversationMessage} from "../../../src/app/reader/message-location.mts";
import {conversationMessagePath, prepareRecordConversationView} from "../../../src/app/reader/view-model.mts";
import {searchConversationMessages} from "../../../src/app/reader/full-text-search.mts";
import {buildRecordMarkdown} from "../../../src/app/export/markdown.mts";
import {parseStreamingJson} from "../../../src/adapters/parser/json-object-stream.mts";
import {emojiGroups, dotEvents} from "../../../src/adapters/parser/source-marks.mts";
import {groupOfficial} from "../../../src/adapters/parser/grouped-official.mts";

const legacy=():JsonObject=>JSON.parse(readFileSync(new URL("./fixtures/04-1.json",import.meta.url),"utf8"));
const msg=(id:string,body=id):JsonObject=>({id,speaker:"user-1",content:[{type:"text",text:body}]});
const resolved:RecordPresentation={conversationName:"Test",platform:"chatgpt",models:[],userAvatar:"u",assistantAvatar:"a",userName:"U",assistantName:"A",effectiveEditedAt:"2026-12-16T00:00:00Z",contentTime:{state:"unavailable"}};
const record=(messages:JsonObject[]):JsonObject=>({...legacy(),schema:"cloudig/conversation/1.0.4",messages});
const page={offset:0,limit:50};
const encoded=(c:JsonObject)=>encodeRecord("conversation",c);

test("legacy objects and new arrays dispatch separately without overwriting source order",()=>{
  const older=legacy();
  for(const version of ["1.0.0","1.0.1","1.0.2","1.0.3"]){
    const raw={...older,schema:"cloudig/conversation/"+version};
    assert.deepEqual(JSON.parse(encoded(raw)),raw);
    assert.equal(messageDefinitions(raw).length,2);
  }
  assert.throws(()=>encoded({...older,schema:"cloudig/conversation/1.0.4"}));
  const m=[msg("q"),{...msg("old"),parent:"q"},{...msg("new"),parent:"q"},{...msg("tail"),parent:"old"}];
  assert.deepEqual(orderMessages(m,"new",undefined,[]),[msg("q"),{branches:[[msg("old"),msg("tail")],[msg("new")]],selected:"new"}]);
  const orphan={...msg("lost"),parent:"absent"},limits:JsonObject[]=[];
  const ordered=orderMessages([...m,orphan],"tail",undefined,limits);
  assert.deepEqual(ordered,[{branches:[[msg("q"),{branches:[[msg("old"),msg("tail")],[msg("new")]],selected:"old"}],[msg("lost")]],selected:"q"}]);
  assert.deepEqual(limits,[{code:"message_order_unknown",at:"/messages/0/branches/1/0"}]);
});

test("independent starts preserve nested choices, identical words and independent Markdown paths",()=>{
  const input:JsonObject[]=[];
  for(let i=0;i<4;i++) {
    input.push(msg("root"+i,"same text"));
    for(let j=0;j<=i;j++)input.push({...msg("leaf"+i+j,"body"+i+j),parent:"root"+i});
  }
  const seq=orderMessages(input,"leaf32",undefined,[]);
  const c=record(seq), flattened=readingOccurrences(seq);
  assert.equal(encoded(c).length>0,true);
  assert.equal(seq.length,1);
  assert.equal(seq[0]!["selected"],"root3");
  assert.equal(selectedSequence(flattened).current,"leaf32");
  assert.equal(selectedSequence(readingOccurrences(orderMessages(input,undefined,undefined,[]))).current,undefined);
  for (const m of input) {
    const id=String(m["id"]);
    assert.equal(flattened.find(x=>x["id"]===id)?.["parent"],m["parent"]);
    if (!m["parent"]) continue;
    const route=selectedSequence(flattened,id);
    assert.deepEqual(route.path.map(i=>flattened[i]!["id"]),[m["parent"],id]);
    assert.equal(route.controls.get(route.path[0]!)?.["total"],4);
    const output=buildRecordMarkdown({conversation:c,resolved,locale:"en",selectedLeaf:id}).parts.filter(p=>typeof p==="string").join("");
    assert.deepEqual(output.match(/body\d+/g),[id.replace("leaf","body")]);
  }
});

test("unlinked ordered logs, explicit root alternatives and structural connector nodes remain distinct",()=>{
  const pair=[msg("a"),msg("b")];
  assert.deepEqual(orderMessages(pair,undefined,undefined,[]),pair);
  assert.deepEqual(orderMessages(pair,"b",undefined,[],true),[{branches:[[msg("a")],[msg("b")]],selected:"b"}]);
  const hidden={id:"shell",content:[]};
  const roots=[hidden,...pair.map(m=>({...m,parent:"shell"})),msg("c")];
  assert.deepEqual(orderMessages(roots,"b",undefined,[]),[{branches:[[msg("a")],[msg("b")],[msg("c")]],selected:"b"}]);
  assert.deepEqual(orderMessages([hidden,msg("a")],undefined,undefined,[],true),[msg("a")]);
  assert.throws(()=>orderMessages([...pair,{...msg("loop"),parent:"loop"}],undefined,undefined,[]),/Cycle/);
});

test("nested branch, repost, author evidence, record clock, search focus and Markdown agree",()=>{
  const main={...msg("main"),messages:[msg("intro"),{branches:[[{...msg("first","only first"),timestamp:"2021-01-01T00:00:00Z"}],[msg("second","only second")]],selected:"second"}]};
  const c=record([main,{ref:{kind:"include",id:"intro"}},{...msg("end"),timestamp:"2020-01-01T00:00:00Z",
    marks:[{kind:"emoji",value:"👀",count:4,authors:[{identity:"user-1"},{role:"assistant"}]}],refs:[{kind:"reply_to",id:"intro",excerpt:"the quote"}]}]);
  c["marks"]=[{kind:"like",count:3}];
  const copy=encoded(c);
  assert.equal(messageDefinitions(c).length,5);
  assert.deepEqual(messageRange(messageDefinitions(c)),{start:"2020-01-01T00:00:00.000Z",end:"2021-01-01T00:00:00.000Z"});
  const projected=projectRecordForReading(c,resolved),shown=prepareRecordConversationView({conversation:c,resolved}).page({page,branchPage:page,navigationPage:page});
  const shownItems=shown["messages"] as JsonObject[];
  assert.equal(shownItems.length,5);assert.equal(shownItems[1]!["discussion_start"],true);
  assert.equal((shownItems[1]!["parent_preview"] as JsonObject)["excerpt"],"main");
  assert.equal((shownItems[3]!["original_preview"] as JsonObject)["excerpt"],"intro");
  assert.equal((shownItems[4]!["refs"] as JsonObject[])[0]!["excerpt"],"the quote");
  assert.equal(shownItems[2]!["id"],"second");assert.equal(shownItems[3]!["included_id"],"intro");
  assert.equal((shownItems[4]!["marks"] as JsonObject[])[0]!["count"],4);
  const hits=[...searchConversationMessages(c,{query:"only first"})];
  assert.equal(hits.length,1);assert.equal([...searchConversationMessages(c,{query:"intro"})].length,1);
  const loc=locateConversationMessage(projected,hits[0]!.message);
  assert.equal(conversationMessagePath(projected,loc.selectedLeaf).path[loc.pathIndex],loc.sourceIndex);
  const md=buildRecordMarkdown({conversation:c,resolved,locale:"en",selectedLeaf:loc.selectedLeaf}).parts.join("");
  assert.match(md,/only first/);assert.doesNotMatch(md,/only second/);assert.match(md,/the quote/);assert.match(md,/👀 4/);assert.match(md,/👍 3/);
  assert.equal(encoded(c),copy);
});

test("a quote can target an earlier page, but hidden reasoning and missing targets do not become quoted prose",()=>{
  const base={...msg("target"),content:[{type:"reasoning",text:"private trace",format:"text"},{type:"markdown",text:"**A real reply**"}]};
  const c=record([base,{...msg("reply"),refs:[{kind:"reply_to",id:"target"},{kind:"reply_to",id:"outside"}]}]);
  const before=encoded(c);
  const v=prepareRecordConversationView({conversation:c,resolved}).page({page:{offset:1,limit:1},navigationPage:page,branchPage:page});
  const refs=(v["messages"] as JsonObject[])[0]!["refs"] as JsonObject[];
  assert.equal(refs[0]!["excerpt"],"A real reply");
  assert.equal(refs[1]!["missing"],true);assert.equal(refs[1]!["excerpt"],undefined);
  assert.equal(encoded(c),before);
});

test("incremental updates protect unselected branches, nested ownership and counts",()=>{
  const make=(answer:string,count:number,extra:boolean)=>{
    const next=record([{...msg("q"),marks:[{kind:"like",count}],messages:[msg("side")]},
      {branches:[[msg("a",answer)],[msg("b"),...(extra?[msg("added")]:[])]],selected:"b"}]);
    (next["source"] as JsonObject)["locator"]="conversation-proof";
    return next;
  };
  const original=make("older",4,false);
  assert(completeExtension(original,make("older",4,true)));
  assert(!completeExtension(original,make("changed",4,true)));
  assert(!completeExtension(original,make("older",3,true)));
  const moved=make("older",4,true),seq=moved["messages"] as JsonObject[];
  delete seq[0]!["messages"];seq.splice(1,0,msg("side"));
  assert(!completeExtension(original,moved));
  const narrowed=make("older",4,true);
  original["message_time"]={start:"2024-01-01T00:00:00Z",end:"2024-12-31T00:00:00Z"};
  assert(!completeExtension(original,narrowed));
  narrowed["message_time"]={start:"2024-05-01T00:00:00Z",end:"2024-06-01T00:00:00Z"};
  assert(!completeExtension(original,narrowed));
  narrowed["message_time"]={start:"2024-01-01T00:00:00Z",end:"2025-01-01T00:00:00Z"};
  assert(completeExtension(original,narrowed));
});

test("Dot binds the assistant name only to a matching profile, room, member and event",()=>{
  const fixture={profile:{id:"persona",display_name:"Iris",owner_account_user_id:"user"},room:{aeon_id:"persona",
    members:[{account_user_id:"bot",aeon_id:"persona"},{account_user_id:"other",aeon_id:"different"}]},
    events:["bot","other","user"].map(id=>({id,account_user_id:id}))};
  const lookup=dotEvents(fixture);
  assert.equal(lookup("bot").name,"Iris");
  assert.equal(lookup("user").name,undefined);
  assert.equal(lookup("other").name,undefined);
  assert.equal(dotEvents({...fixture,room:{...fixture.room,aeon_id:"other"}})("bot").name,undefined);
});

test("a participant name alone never declares a model for a new record",()=>{
  const c=record([{...msg("agent"),speaker:"assistant-1"}]);
  const saved=(projectRecordForReading(c,resolved)["messages"] as JsonObject[])[0]!;
  assert.equal(saved["model"],undefined);
  c["models"]=[saved["name"]!];
  assert.equal((projectRecordForReading(c,resolved)["messages"] as JsonObject[])[0]!["model"],saved["name"]);
});

test("a reaction never inherits the speaker; source totals survive missing accounts",()=>{
  const noProof=dotEvents({events:[{id:"m",reactions:{unknown:"🔍"}}]})("m");
  assert.deepEqual(noProof.marks,[{kind:"emoji",value:"🔍",count:1}]);
  const own=dotEvents({profile:{owner_account_user_id:"owner"},events:[{id:"m",account_user_id:"owner",reactions:{owner:"🔍"}}]})("m");
  assert.deepEqual(own.marks,[{kind:"emoji",value:"🔍",authors:[{identity:"owner",role:"user"}]}]);
  assert.deepEqual(emojiGroups([{symbol:"x",count:5,author:{role:"user"}}]),[{kind:"emoji",value:"x",count:5,authors:[{role:"user"}]}]);
});

test("illegal branch tails, missing inclusions, invented marker IDs and noncanonical writer segments are rejected",()=>{
  const fork={branches:[[msg("a")],[msg("b")]]};
  for(const items of [[fork,msg("tail")],[{...fork,selected:"none"}],[{ref:{kind:"include",id:"lost"}}],
    [{...msg("a"),marks:[{kind:"like",authors:[{identity:"ghost"}]}]}],[{id:"root",content:[]}],[msg("a"),msg("a")]])assert.throws(()=>encoded(record(items)));
  assert.throws(()=>encoded({...record([msg("a")]),limitations:[{code:"made_up"}]}),/Unregistered/);
  const c=record([msg("q")]);
  c["resources"]=[{id:"r",kind:"file",mime:"text/plain",bytes:2,sha256:"fb8e20fc2e4c3f248c60c39bd652f3c1347298bb977b8b4d5903b85055620603",availability:"embedded",data_base64:["YQ==","Yg=="]}];
  assert(validateRecord("conversation",c).ok);
  assert.throws(()=>prepareRecordEncoding("conversation",c),/segment/);
});

test("230 successive forks remain readable after streaming, without quadratic indentation",async()=>{
  let route=[msg("end")];
  for(let i=0;i<230;i++)route=[msg("step"+i),{branches:[route,[msg("other"+i)]],selected:String(route[0]!["id"])}];
  const raw=record(route), prepared=prepareRecordEncoding("conversation",raw);
  const s=encoded(raw);assert.equal([...prepared.chunks()].join(""),s);
  assert(s.length<JSON.stringify(raw).length*5);
  const r=await parseStreamingJson(Readable.from([...prepared.chunks()].map(t=>Buffer.from(t))),undefined,
    {maxDepth:RECORD_ENCODING_LIMITS.conversationDepth,string:()=>undefined});
  assert(validateRecord("conversation",r).ok);assert.equal(messageDefinitions(r as JsonObject).length,461);
  const projected=projectRecordForReading(r as JsonObject,resolved);
  assert.equal(conversationMessagePath(projected).selected,"end");
});

test("Takeout retains distinct agent query URLs and sorts only within each conversation",()=>{
  const activity=(time:string,query:string)=>({title:"Prompted hello",time,details:[{name:"https://gemini.google.com/app/demo"+query}]});
  const groups=groupOfficial("activity",[activity("2026-01-03",""),activity("2026-01-02","?target=agent"),activity("2026-01-01","")]);
  assert.equal(groups.length,2);assert.equal(groups[0]!.items[0]!["time"],"2026-01-01");assert.notEqual(groups[0]!.selector,groups[1]!.selector);
});
