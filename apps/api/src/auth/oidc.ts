import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { unauthorized } from './errors.js';

export interface OidcConfig { issuer: string; audience: string; jwksUrl: string }
export interface VerifiedIdentity { issuer: string; subject: string; expiresAt: number }
export type VerifyIdentity = (token: string) => Promise<VerifiedIdentity>;

function httpsUrl(value: string, name: string): URL {
  const u = new URL(value);
  if (u.protocol !== 'https:' || u.username || u.password || u.hash || u.search) {
    throw new Error(name + ' must be an HTTPS URL without credentials, query or fragment');
  }
  return u;
}
export function oidcConfig(env: NodeJS.ProcessEnv): OidcConfig {
  const issuer = env.OIDC_ISSUER;
  const audience = env.OIDC_AUDIENCE;
  const jwksUrl = env.OIDC_JWKS_URL;
  if (!issuer || !audience || !jwksUrl || audience.trim() !== audience) {
    throw new Error('OIDC_ISSUER, OIDC_AUDIENCE and OIDC_JWKS_URL are required');
  }
  httpsUrl(issuer, 'OIDC_ISSUER');
  httpsUrl(jwksUrl, 'OIDC_JWKS_URL');
  return { issuer, audience, jwksUrl };
}

// RFC 9068 JWT access-token profile. Identity-provider integration must use an API
// audience distinct from the client ID, RS256 and typ=at+jwt. Never accept ID tokens.
export function createOidcVerifier(config: OidcConfig, keys?: JWTVerifyGetKey): VerifyIdentity {
  httpsUrl(config.issuer, 'OIDC_ISSUER');
  const jwks = keys ?? createRemoteJWKSet(httpsUrl(config.jwksUrl,'OIDC_JWKS_URL'), {
    timeoutDuration: 3000, cooldownDuration: 30000, cacheMaxAge: 300000
  });
  if (!config.audience.trim()) throw new Error('OIDC audience required');
  return async token => {
    try {
      const { payload } = await jwtVerify(token, jwks, {
        issuer: config.issuer,
        audience: config.audience,
        algorithms: ['RS256'],
        typ: 'at+jwt',
        requiredClaims: ['iss','sub','aud','iat','exp','client_id','jti'],
        maxTokenAge: 3600,
        clockTolerance: 0,
      });
      if (typeof payload.sub !== 'string' || !payload.sub.trim() || payload.sub.length > 512 ||
          typeof payload.client_id !== 'string' || !payload.client_id.trim() || payload.client_id.length > 512 ||
          typeof payload.jti !== 'string' || !payload.jti.trim() || payload.jti.length > 512 ||
          typeof payload.exp !== 'number' || typeof payload.iat !== 'number' ||
          !Number.isSafeInteger(payload.exp) || !Number.isSafeInteger(payload.iat) ||
          payload.exp <= payload.iat || payload.exp - payload.iat > 3600 ||
          payload.iat > Math.floor(Date.now()/1000)) throw unauthorized();
      // No authorization based on token role, groups, email or client-supplied fields.
      return {issuer:config.issuer,subject:payload.sub,expiresAt:payload.exp*1000};
    } catch { throw unauthorized(); }
  };
}
