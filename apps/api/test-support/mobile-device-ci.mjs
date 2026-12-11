// CI-only loopback handoff to Android emulator; never exposed by application
// server or embedded in APK. All identities are ephemeral, signed fixtures.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
const file=process.env.PF_E2E_FIXTURE;
if(process.env.CI!=='true'||!file||process.env.PF_MOBILE_WORKSHOP!=='true')throw Error('Disposable mobile CI required');
const data=await readFile(file);
const parsed=JSON.parse(data);
if(parsed.origin!=='http://127.0.0.1:3101'||!parsed.host||!parsed.notesDeck)throw Error('Invalid fixture');
const server=createServer((req,res)=>{
  if(req.method!=='GET'||req.url!=='/fixture'||!['127.0.0.1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)){
    res.writeHead(404).end();return;
  }
  res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store','X-PresentFlow-Fixture':'device-ci-v1','Content-Length':data.length});res.end(data);
});
server.listen(3102,'127.0.0.1',()=>console.log('Mobile fixture handoff ready'));
