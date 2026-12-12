// CI-only loopback handoff and bounded cross-client barriers. Never imported
// by the application. Coordination contains only ephemeral synthetic session data.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
const file=process.env.PF_E2E_FIXTURE;
if(process.env.CI!=='true'||!file||process.env.PF_MOBILE_WORKSHOP!=='true')throw Error('Disposable mobile CI required');
const data=await readFile(file);
const parsed=JSON.parse(data);
if(parsed.origin!=='http://127.0.0.1:3101'||!parsed.host||!parsed.notesDeck)throw Error('Invalid fixture');
const stages=new Set(['native-room','browser-ready','native-workshop-moved','workshop-observed','native-joined','education-advanced','native-review','offline-ready','native-draft','online-ready','native-recovered','education-ended','native-ended','browser-finished','authoring-offline','authoring-offline-ready','authoring-offline-retained','authoring-online-ready','authoring-finished']);
const values=new Map();
function reply(res,status,value){
  const bytes=Buffer.from(JSON.stringify(value));
  res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','Content-Length':bytes.length});res.end(bytes);
}
const server=createServer(async(req,res)=>{
  if(!['127.0.0.1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)){res.writeHead(404).end();return;}
  // Credential-free health probe for actual emulator transport.
  if(req.method==='GET'&&req.url==='/healthz'){reply(res,200,{status:'ok',service:'presentflow-ci-handoff'});return;}
  if(req.method==='GET'&&req.url==='/fixture'){
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store','X-PresentFlow-Fixture':'device-ci-v1','Content-Length':data.length});res.end(data);return;
  }
  const name=/^\/coord\/([a-z-]+)$/.exec(req.url??'')?.[1];
  if(process.env.PF_MULTI_CLIENT!=='true'||!name||!stages.has(name)){res.writeHead(404).end();return;}
  if(req.method==='GET'){if(values.has(name))reply(res,200,values.get(name));else reply(res,404,{});return;}
  if(req.method!=='POST'){res.writeHead(405).end();return;}
  try{
    const parts=[];let size=0;
    for await(const chunk of req){size+=chunk.length;if(size>2048){res.writeHead(413).end();return;}parts.push(chunk);}
    const value=JSON.parse(Buffer.concat(parts).toString('utf8'));
    const room=name==='native-room'||name==='browser-ready';
    const valid=room?value&&Object.keys(value).sort().join(',')==='code,id'&&/^[0-9a-f-]{36}$/.test(value.id)&&/^[A-HJ-NP-Z2-9]{12}$/.test(value.code):
      value&&Object.keys(value).join(',')==='ok'&&value.ok===true;
    if(!valid||values.has(name)){reply(res,409,{});return;}
    values.set(name,value);reply(res,201,{ok:true});
  }catch{reply(res,400,{});}
});
server.listen(3102,'127.0.0.1',()=>console.log('Mobile fixture handoff ready'));
