import {Pool} from 'pg';
if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL required');
const pool=new Pool({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:3000,query_timeout:15000});
try{
  const result=await pool.query('DELETE FROM private_pptx_imports WHERE expires_at<=clock_timestamp()');
  console.log('Expired private PPTX candidates removed:',result.rowCount??0);
}finally{await pool.end();}
