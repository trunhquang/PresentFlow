import type {Pool,PoolClient} from 'pg';
import {AuthService,type Principal} from '../auth/service.js';
import {AuthError,unauthorized} from '../auth/errors.js';
import {uuidPattern} from '../auth/credentials.js';

export const MAX_NOTE_LENGTH=50000;
export const MAX_NOTE_VERSION=2147483647;
export type NoteDto={body:string;version:number};
export type NoteUpdate={body:string;expectedVersion:number};

function identifier(value:string):string{
  if(typeof value!=='string'||!uuidPattern.test(value))throw new AuthError(422,'INVALID_INPUT');
  return value.toLowerCase();
}
function validate(input:NoteUpdate){
  // Count Unicode scalar values like PostgreSQL length(text). Never silently
  // replace an invalid UTF-16 surrogate or NUL in the submitted draft.
  if(typeof input.body!=='string'||Array.from(input.body).length>MAX_NOTE_LENGTH||
    /[\u0000\uD800-\uDFFF]/u.test(input.body)||
    !Number.isInteger(input.expectedVersion)||input.expectedVersion<0||input.expectedVersion>MAX_NOTE_VERSION){
    throw new AuthError(422,'INVALID_INPUT');
  }
}

export class PrivateNotesService{
  constructor(private readonly pool:Pool,private readonly auth:AuthService){}
  private async transaction<T>(principal:Principal,sessionId:string,slideId:string,
      work:(db:PoolClient,keys:[string,string,string])=>Promise<T>):Promise<T>{
    const sid=identifier(sessionId),slide=identifier(slideId);
    const db=await this.pool.connect();
    try{
      await db.query('BEGIN');
      await db.query("SET LOCAL lock_timeout='3000ms'");
      await db.query("SET LOCAL statement_timeout='5000ms'");
      // Authorization and note acquisition/update share the transaction.
      // Session, membership and credential read locks serialize against end,
      // revocation and release changes. The owner ID is never client input.
      const scope=await this.auth.requireSlide(principal,sid,slide,'note',db,'read');
      const result=await work(db,[sid,scope.membershipId,slide]);
      if(principal.expiresAt<=Date.now())throw unauthorized();
      await db.query('COMMIT');return result;
    }catch(error){await db.query('ROLLBACK');throw error;}
    finally{db.release();}
  }
  private async current(db:PoolClient,keys:[string,string,string]):Promise<NoteDto>{
    const {rows}=await db.query<NoteDto>('SELECT body,version FROM notes WHERE session_id=$1 AND membership_id=$2 AND slide_id=$3',keys);
    return rows[0]??{body:'',version:0};
  }
  async get(principal:Principal,sessionId:string,slideId:string):Promise<NoteDto>{
    return this.transaction(principal,sessionId,slideId,(db,keys)=>this.current(db,keys));
  }
  async save(principal:Principal,sessionId:string,slideId:string,input:NoteUpdate):Promise<NoteDto>{
    validate(input);
    return this.transaction(principal,sessionId,slideId,async(db,keys)=>{
      // Atomic compare-and-set. INSERT handles simultaneous first saves;
      // UPDATE locks only the owned note and rechecks expected version.
      // Empty body is a normal saved value, not deletion/reset of version.
      const result=input.expectedVersion===0
        ?await db.query<NoteDto>(`
          INSERT INTO notes(session_id,membership_id,slide_id,body,version)
          VALUES($1,$2,$3,$4,1)
          ON CONFLICT(session_id,membership_id,slide_id) DO NOTHING
          RETURNING body,version
        `,[...keys,input.body])
        :await db.query<NoteDto>(`
          UPDATE notes SET body=$4,version=version+1,updated_at=clock_timestamp()
          WHERE session_id=$1 AND membership_id=$2 AND slide_id=$3
            AND version=$5 AND version<2147483647
          RETURNING body,version
        `,[...keys,input.body,input.expectedVersion]);
      if(result.rows[0])return result.rows[0];

      const actual=await this.current(db,keys);
      // A lost response can be retried with the exact same base and body.
      // This is a convergent acknowledgement of the current stored value,
      // not a historical operation receipt. An intervening edit is a conflict.
      if(actual.version===input.expectedVersion+1&&actual.body===input.body)return actual;
      if(actual.version===MAX_NOTE_VERSION&&input.expectedVersion===MAX_NOTE_VERSION){
        throw new AuthError(409,'NOTE_VERSION_EXHAUSTED');
      }
      throw new AuthError(409,'NOTE_VERSION_CONFLICT');
    });
  }
}
