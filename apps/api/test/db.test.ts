import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { migrate } from '../src/db/migrate.js';
import { buildServer } from '../src/server.js';

const url = process.env.TEST_DATABASE_URL;
// CI requires a disposable PostgreSQL database; no fallback to a production database.
test('PostgreSQL migration and cross-session/release constraints', {skip: !url}, async () => {
  const pool = new Pool({connectionString:url});
  try {
    await migrate(pool);
    assert.deepEqual(await migrate(pool),[]);
    const {app}=buildServer({pool});
    try { assert.equal((await app.inject('/readyz')).statusCode,200); }
    finally {await app.close();}
    const db=await pool.connect();
    try {
      await db.query('BEGIN');
      const teacher=randomUUID();
      await db.query("INSERT INTO users(id,oidc_issuer,oidc_subject,teacher_entitled) VALUES($1,'https://issuer.example.test',$2,true)",[teacher,teacher]);
      async function fixture(c:PoolClient) {
        const room=randomUUID(), deck=randomUUID(), rev=randomUUID(), slide=randomUUID(), locked=randomUUID(), session=randomUUID(), member=randomUUID();
        await c.query("INSERT INTO rooms(id,owner_user_id,name) VALUES($1,$2,'Synthetic room')",[room,teacher]);
        await c.query("INSERT INTO decks(id,room_id,title) VALUES($1,$2,'Synthetic deck')",[deck,room]);
        await c.query("INSERT INTO deck_revisions(id,deck_id,room_id,revision) VALUES($1,$2,$3,1)",[rev,deck,room]);
        await c.query("INSERT INTO slides(id,revision_id,ordinal,title,body) VALUES($1,$3,1,'Welcome','Released'),($2,$3,2,'Future','Unreleased')",[slide,locked,rev]);
        await c.query("INSERT INTO assets(id,slide_id,object_key,media_type,kind) VALUES($1,$2,$3,'image/png','image')",[randomUUID(),slide,'test/'+slide]);
        await c.query("UPDATE deck_revisions SET approved_at=now() WHERE id=$1",[rev]);
        await c.query("INSERT INTO sessions(id,room_id,deck_revision_id,current_slide_id,join_code_digest,join_expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '1 hour')",[session,room,rev,slide,randomBytes(32)]);
        await c.query("INSERT INTO releases(session_id,deck_revision_id,slide_id) VALUES($1,$2,$3)",[session,rev,slide]);
        await c.query("INSERT INTO memberships(id,session_id,room_id,role,display_name) VALUES($1,$2,$3,'participant','Synthetic learner')",[member,session,room]);
        return {room,rev,slide,locked,session,member};
      }
      const a=await fixture(db), b=await fixture(db);
      await db.query('SET CONSTRAINTS ALL IMMEDIATE');
      async function rejects(sql:string, params:unknown[], code='23503') {
        await db.query('SAVEPOINT negative');
        try { await assert.rejects(db.query(sql,params), (err:unknown)=>typeof err==='object'&&err!==null&&'code' in err&&err.code===code); }
        finally { await db.query('ROLLBACK TO SAVEPOINT negative'); await db.query('RELEASE SAVEPOINT negative'); }
      }
      await rejects("UPDATE slides SET body='changed' WHERE id=$1",[a.slide],'23514');
      await rejects("DELETE FROM slides WHERE id=$1",[a.locked],'23514');
      await rejects("UPDATE deck_revisions SET approved_at=NULL WHERE id=$1",[a.rev],'23514');
      await rejects("UPDATE assets SET object_key='changed' WHERE slide_id=$1",[a.slide],'23514');
      await rejects("INSERT INTO slides(id,revision_id,ordinal,title,body) VALUES($1,$2,3,'New','New')",[randomUUID(),a.rev],'23514');
      await rejects('INSERT INTO releases(session_id,deck_revision_id,slide_id) VALUES($1,$2,$3)',[a.session,b.rev,b.slide]);
      await rejects('UPDATE sessions SET current_slide_id=$1 WHERE id=$2',[a.locked,a.session]);
      await rejects("INSERT INTO notes(session_id,membership_id,slide_id,body) VALUES($1,$2,$3,'private')",[a.session,b.member,a.slide]);
      await rejects("INSERT INTO notes(session_id,membership_id,slide_id,body) VALUES($1,$2,$3,'private')",[a.session,a.member,a.locked]);
      await rejects("INSERT INTO memberships(id,session_id,room_id,role,display_name) VALUES($1,$2,$3,'participant','wrong room')",[randomUUID(),a.session,b.room]);
      await rejects("INSERT INTO command_receipts(session_id,command_id,actor_membership_id,payload_hash,response_sequence,response_slide_id) VALUES($1,$2,$3,$4,1,$5)",[a.session,randomUUID(),a.member,randomBytes(32),a.slide]);
      await db.query("INSERT INTO notes(session_id,membership_id,slide_id,body) VALUES($1,$2,$3,'own note')",[a.session,a.member,a.slide]);
      assert.equal((await db.query('SELECT body FROM notes WHERE session_id=$1 AND membership_id=$2',[a.session,a.member])).rows[0]?.body,'own note');
    } finally { await db.query('ROLLBACK'); db.release(); }
  } finally {await pool.end();}
});
