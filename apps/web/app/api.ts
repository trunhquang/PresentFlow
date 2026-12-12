export type Room={roomId:string;name:string};
export type Revision={revisionId:string;roomId:string;title:string;revision:number};
export type LiveSession={sessionId:string;roomId:string;title:string};
export type Workspace={rooms:Room[];revisions:Revision[];sessions:LiveSession[];limited:boolean};
export type Slide={slideId:string;title:string;body:string;authorizedAssetIds:string[]};
export type Presenter={sessionId:string;sequence:number;currentSlide:Slide;speakerNotes:string;nextSlide:Slide|null;outline:{slideId:string;ordinal:number;title:string}[]};
export type Snapshot={sessionId:string;state:'ended';sequence:number}|{sessionId:string;state:'live';sequence:number;currentSlideId:string;currentSlide:Slide;releasedSlides?:{slideId:string;ordinal:number}[]};
export type Start={sessionId:string;joinCode:string;joinExpiresAt:string;snapshot:Snapshot};
export type Command={commandId:string;expectedSequence:number}&({action:'next'|'previous'}|{action:'jump';slideId:string});
export type End={commandId:string;expectedSequence:number};
export class ApiError extends Error{
  constructor(readonly status:number,readonly code:string){super(code);}
}
const root='/api/pf/v1';
export async function response(token:string,path:string,payload?:unknown,signal?:AbortSignal,method?:'PUT'|'DELETE'){
  let result:Response;
  try{
    result=await fetch(root+path,{method:method??(payload===undefined?'GET':'POST'),headers:{...(token?{Authorization:'Bearer '+token}:{}),...(payload===undefined?{}:{'Content-Type':'application/json'})},
      body:payload===undefined?undefined:JSON.stringify(payload),signal,cache:'no-store',credentials:'omit'});
  }catch{throw new ApiError(503,'CONNECTION_LOST');}
  if(!result.ok){
    const error=await result.json().catch(()=>({}));
    throw new ApiError(result.status,typeof error.code==='string'?error.code:'SERVICE_UNAVAILABLE');
  }
  return result;
}
export async function api<T>(token:string,path:string,payload?:unknown,signal?:AbortSignal,method?:'PUT'|'DELETE'):Promise<T>{
  const r=await response(token,path,payload,signal,method);
  try{return await r.json() as T;}catch{throw new ApiError(503,'INVALID_RESPONSE');}
}
export const denied=(error:unknown)=>error instanceof ApiError&&[401,403,404].includes(error.status);
export function explain(error:unknown){
  const code=error instanceof ApiError?error.code:'SERVICE_UNAVAILABLE';
  const messages:Record<string,string>={
    UNAUTHORIZED:'Phiên xác thực không hợp lệ hoặc đã hết hạn.',
    FORBIDDEN:'Tài khoản không được cấp quyền thao tác.',
    NOT_FOUND:'Không tìm thấy tài nguyên được phép truy cập.',
    STALE_SEQUENCE:'Phiên vừa thay đổi. Đã yêu cầu đồng bộ lại; hãy kiểm tra trước khi gửi lệnh mới.',
    SESSION_ENDED:'Phiên trình chiếu đã kết thúc.',
    COMMAND_CONFLICT:'Mã lệnh không khớp nội dung. Không tự động gửi lại.',
    SLIDE_BOUNDARY:'Đã tới giới hạn bài trình chiếu.',
    SLIDE_ALREADY_CURRENT:'Slide này đang được trình chiếu.',
    JOIN_RATE_LIMITED:'Quá nhiều lượt tham gia. Vui lòng thử lại sau một phút.',
    NOTE_VERSION_CONFLICT:'Ghi chú đã thay đổi trên máy chủ.',
    NOTE_VERSION_EXHAUSTED:'Ghi chú đã đạt giới hạn phiên bản.',
    ASSET_UNAVAILABLE:'Tài nguyên chưa khả dụng.',
    INVALID_INPUT:'Thông tin nhập chưa hợp lệ.',
    CONNECTION_LOST:'Không thể kết nối. Kiểm tra kết nối rồi thử lại.',
    SERVICE_UNAVAILABLE:'Máy chủ chưa sẵn sàng hoặc kết nối gián đoạn.',
    INVALID_RESPONSE:'Phản hồi máy chủ không hợp lệ.'
  };
  return messages[code]??'Thao tác không thành công. Vui lòng kiểm tra lại.';
}
export function sessionPath(sessionId:string,resource:string){return '/sessions/'+sessionId+'/'+resource;}
