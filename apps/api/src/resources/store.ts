import { constants } from 'node:fs';
import { lstat,open,realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isAbsolute,join } from 'node:path';
import { AuthError } from '../auth/errors.js';

export const MAX_ASSET_BYTES=8*1024*1024;
const KEY=/^sha256:([a-f0-9]{64})$/;
export const isContentKey=(value:string)=>KEY.test(value);
export const assetUnavailable=()=>new AuthError(503,'ASSET_UNAVAILABLE');
export interface PrivateAssetStore {
  // This is an internal adapter, never accepts a caller-supplied object key.
  readVerified(objectKey:string):Promise<Buffer>;
}
export function contentKey(bytes:Buffer):string{
  return 'sha256:'+createHash('sha256').update(bytes).digest('hex');
}

// Local content-addressed private object store. The deployment administrator
// provisions a dedicated, non-web-served, owner-only directory. No write API,
// raw object URL, symlink traversal, directory listing or upload is exposed.
export class FileAssetStore implements PrivateAssetStore {
  private active=0;
  private constructor(private readonly root:string){}
  static async open(root:string){
    if(!isAbsolute(root))throw new Error('PRIVATE_ASSET_ROOT must be an absolute private directory');
    const info=await lstat(root);
    if(!info.isDirectory()||info.isSymbolicLink()||(info.mode&0o077)!==0)throw new Error('PRIVATE_ASSET_ROOT must be a non-symlink owner-only directory');
    return new FileAssetStore(await realpath(root));
  }
  async readVerified(objectKey:string):Promise<Buffer>{
    const digest=KEY.exec(objectKey)?.[1];
    if(!digest||this.active>=8)throw assetUnavailable();
    this.active++;
    try{
      // Open a flat filename derived from the digest. O_NOFOLLOW rejects
      // symlinks; O_NONBLOCK prevents opening a FIFO from hanging a DB lock.
      const file=await open(join(this.root,digest),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try{
        const info=await file.stat();
        if(!info.isFile()||info.size<1||info.size>MAX_ASSET_BYTES)throw assetUnavailable();
        const bytes=Buffer.alloc(info.size);
        let offset=0;
        while(offset<bytes.length){
          const {bytesRead}=await file.read(bytes,offset,bytes.length-offset,offset);
          if(bytesRead===0)throw assetUnavailable();
          offset+=bytesRead;
        }
        const extra=Buffer.alloc(1);
        if((await file.read(extra,0,1,offset)).bytesRead!==0||contentKey(bytes)!==objectKey)throw assetUnavailable();
        return bytes;
      }finally{await file.close();}
    }catch{throw assetUnavailable();}
    finally{this.active--;}
  }
}
