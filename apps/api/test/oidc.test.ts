import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, exportJWK, createLocalJWKSet, SignJWT } from 'jose';
import { createOidcVerifier, oidcConfig } from '../src/auth/oidc.js';
import { AuthError } from '../src/auth/errors.js';
import { bearer, joinSecret, newJoinCode, joinCodeDigest, normalizeJoinCode } from '../src/auth/credentials.js';
import { randomBytes } from 'node:crypto';

const config={issuer:'https://issuer.example.test',audience:'presentflow-api',jwksUrl:'https://issuer.example.test/jwks'};
const denied=(e:unknown)=>e instanceof AuthError&&e.status===401;

test('OIDC access tokens: verify real signatures and reject wrong issuer, audience, type and claims',async t=>{
  const keys=await generateKeyPair('RS256');
  const wrong=await generateKeyPair('RS256');
  const jwks=createLocalJWKSet({keys:[{...await exportJWK(keys.publicKey),kid:'k1',alg:'RS256',use:'sig'}]});
  const verify=createOidcVerifier(config,jwks);
  const now=Math.floor(Date.now()/1000);
  const base={iss:config.issuer,aud:config.audience,sub:'subject-1',iat:now,exp:now+600,client_id:'presentflow-web',jti:'token-1',role:'admin'};
  const sign=(claims:Record<string,unknown>,typ='at+jwt',key=keys.privateKey)=>
    new SignJWT(claims).setProtectedHeader({alg:'RS256',kid:'k1',typ}).sign(key);
  await t.test('valid access token resolves identity only',async()=>{
    assert.deepEqual(await verify(await sign(base)),{issuer:config.issuer,subject:'subject-1',expiresAt:base.exp*1000});
  });
  const {exp:_exp,...noExpiry}=base;
  const {sub:_sub,...noSubject}=base;
  const {client_id:_client,...noClient}=base;
  const {jti:_jti,...noJti}=base;
  const cases:Array<[string,()=>Promise<string>]>=[
    ['wrong key',()=>sign(base,'at+jwt',wrong.privateKey)],
    ['wrong issuer',()=>sign({...base,iss:'https://other.example.test'})],
    ['wrong audience',()=>sign({...base,aud:'frontend-client'})],
    ['ID token type',()=>sign(base,'JWT')],
    ['expired',()=>sign({...base,iat:now-300,exp:now-1})],
    ['not yet valid',()=>sign({...base,nbf:now+300})],
    ['missing expiration',()=>sign(noExpiry)],
    ['missing subject',()=>sign(noSubject)],
    ['missing client_id',()=>sign(noClient)],
    ['missing jti',()=>sign(noJti)],
    ['overlong lifetime',()=>sign({...base,exp:now+7200})],
    ['future issued-at',()=>sign({...base,iat:now+60})],
    ['disallowed HMAC algorithm',()=>new SignJWT(base).setProtectedHeader({alg:'HS256',typ:'at+jwt',kid:'k1'}).sign(randomBytes(32))],
    ['unsecured JWT',async()=>Buffer.from(JSON.stringify({alg:'none',typ:'at+jwt'})).toString('base64url')+'.'+Buffer.from(JSON.stringify(base)).toString('base64url')+'.'],
    ['malformed token',async()=>'not-a-jwt'],
  ];
  for(const [label,make] of cases) await t.test(label,async()=>{const token=await make();await assert.rejects(verify(token),denied);});
});

test('strict configuration and credential parsing',()=>{
  assert.deepEqual(oidcConfig({OIDC_ISSUER:config.issuer,OIDC_AUDIENCE:config.audience,OIDC_JWKS_URL:config.jwksUrl}),config);
  assert.throws(()=>oidcConfig({}));
  assert.throws(()=>oidcConfig({OIDC_ISSUER:'http://issuer.example.test',OIDC_AUDIENCE:'api',OIDC_JWKS_URL:config.jwksUrl}));
  assert.throws(()=>oidcConfig({OIDC_ISSUER:config.issuer,OIDC_AUDIENCE:'api',OIDC_JWKS_URL:'https://user:pass@issuer.example.test/jwks'}));
  assert.equal(bearer('Bearer abc.def.ghi'),'abc.def.ghi');
  assert.equal(bearer('bearer pfg1_example'),'pfg1_example');
  for(const value of [undefined,'Basic abc','Bearer  abc','Bearer a,b','Bearer a b', ['Bearer a']]) assert.throws(()=>bearer(value),denied);
  assert.throws(()=>joinSecret('short'));
  const secret=joinSecret(randomBytes(32).toString('base64url'));
  const code=newJoinCode();
  assert.match(code,/^[A-HJ-NP-Z2-9]{12}$/);
  assert.equal(normalizeJoinCode(code.toLowerCase()),code);
  assert.deepEqual(joinCodeDigest(secret,code),joinCodeDigest(secret,code.toLowerCase()));
  assert.notDeepEqual(joinCodeDigest(secret,code),joinCodeDigest(randomBytes(32),code));
  assert.throws(()=>normalizeJoinCode('bad'));
});
