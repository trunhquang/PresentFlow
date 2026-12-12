'use strict';
const $=id=>document.getElementById(id);
let slides=[],selected=0,rev=0,savedVersion=0,dirty=true,online=true,conflict=false,approved=false,suggestion=null,topicDraft=null,editEpoch=0;
const slide=(title,body='',notes='',template='content')=>({title,body,notes,template});
function hide(id,yes=true){$(id).hidden=yes}
function phone(v){$('workspace').dataset.phone=v;document.querySelectorAll('[data-phone]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.phone===v)))}
function source(v){['manual','topic','pptx'].forEach(s=>hide(s+'-source',s!==v));document.querySelectorAll('[data-source]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.source===v)))}
function status(s,kind='warn'){const n=$('state');n.textContent=s;n.className='status '+kind}
function current(){return slides[selected]}
function valid(){return slides.length>0&&slides.length<=60&&slides.every(s=>s.title.trim()&&s.title.length<=200&&s.body.length<=8000&&s.notes.length<=8000)}
function canApprove(){return !approved&&online&&!dirty&&!conflict&&!suggestion&&valid()}
function mark(){dirty=true;editEpoch++;hide('approval');renderState()}
function renderState(){
 if(approved)status('Đã duyệt · Revision '+rev,'ok');
 else if(conflict)status('Xung đột phiên bản','error');
 else if(!online)status('Ngoại tuyến · Bản nháp');
 else if(dirty)status('Chưa lưu · v'+savedVersion);
 else status('Đã lưu mẫu · v'+savedVersion,'ok');
 $('workspace').dataset.mode=approved?'approved':'draft';
 $('save').disabled=approved||!online||conflict||!dirty||!valid();
 $('approve').disabled=!canApprove();hide('clone',!approved);
 $('approval-hint').textContent=approved?'Đã duyệt mẫu. Không có phiên live. Tạo bản nháp mới để sửa.':!online?'Kết nối lại trước khi lưu và duyệt.':conflict?'Giải quyết conflict trước khi duyệt.':dirty?'Lưu bản nháp trước khi duyệt.':suggestion?'Áp dụng hoặc bỏ qua đề xuất trước khi duyệt.':'Sẵn sàng review và duyệt; không tự bắt đầu phiên.';
 $('offline').setAttribute('aria-pressed',String(!online));$('offline').textContent=online?'Mô phỏng offline':'Kết nối lại mẫu';hide('resolve',!conflict);
 if(suggestion){const stale=suggestion.epoch!==editEpoch||suggestion.index!==selected;const exceeds=Array.from(suggestion.body).length>8000||Array.from(suggestion.notes).length>8000;$('apply').disabled=stale||exceeds||!online||conflict||approved;$('ai-status').textContent=stale?'Đề xuất đã cũ — bản nháp thay đổi; hãy bỏ qua và tạo lại.':exceeds?'Đề xuất vượt giới hạn nội dung — không thể áp dụng.':'Đề xuất mẫu đang chờ review.'}
}
function renderStage(){const s=current();if(!s)return;$('stage-title').textContent=s.title||'Slide chưa có tiêu đề';$('stage-body').textContent=s.body;$('template-label').textContent={title:'Tiêu đề',content:'Nội dung',quiz:'Quiz placeholder'}[s.template];$('slide-count').textContent=slides.length+' slide'}
function render(){
 const s=current();if(!s)return;const list=$('outline');list.replaceChildren();
 slides.forEach((item,i)=>{const b=document.createElement('button');b.textContent=String(i+1).padStart(2,'0')+' · '+(item.title||'Chưa đặt tiêu đề');b.setAttribute('aria-pressed',String(i===selected));b.addEventListener('click',()=>{selected=i;render();phone('edit')});list.append(b)});
 for(const id of ['title','body','notes','template']){$(id).value=s[id];$(id).disabled=approved}
 $('prev').disabled=selected===0;$('next').disabled=selected===slides.length-1;$('up').disabled=approved||selected===0;$('down').disabled=approved||selected===slides.length-1;$('remove').disabled=approved||slides.length===1;$('add').disabled=approved||slides.length>=60;
 renderStage();renderState()
}
function begin(items){slides=items;selected=0;rev++;savedVersion=0;editEpoch=0;dirty=true;online=true;conflict=false;approved=false;suggestion=null;hide('comparison');hide('approval');$('ai-status').textContent='';hide('create');hide('author',false);phone('edit');render()}
function demoSuggestion(kind){if(approved)return;const s=current();suggestion={epoch:editEpoch,index:selected,version:savedVersion,original:s.body,body:kind==='rewrite'?'Nội dung viết lại mẫu: '+s.body:'Tóm tắt mẫu: '+s.body.slice(0,500),notes:kind==='rewrite'?s.notes:'Gợi ý ghi chú mẫu: trình bày lợi ích và ví dụ.'};$('original').textContent=suggestion.original;$('suggested').textContent=suggestion.body+'\n\n'+suggestion.notes;$('source-version').textContent='Nguồn v'+savedVersion;hide('comparison',false);renderState()}
function dismiss(){suggestion=null;hide('comparison');$('ai-status').textContent='Đã bỏ qua đề xuất mẫu.';renderState()}
document.querySelectorAll('[data-source]').forEach(b=>b.addEventListener('click',()=>source(b.dataset.source)));
document.querySelectorAll('.phone-nav [data-phone]').forEach(b=>b.addEventListener('click',()=>phone(b.dataset.phone)));
$('paste').addEventListener('input',()=>$('paste').setCustomValidity(''));
$('create-manual').onclick=()=>{const raw=$('paste').value,chunks=raw.split(/\n---\s*\n/).map(x=>x.trim()).filter(Boolean);const items=chunks.map((x,i)=>{const lines=x.split('\n');return slide(lines.shift(),lines.join('\n'),'',i===0?'title':'content')});if(Array.from(raw).length>40000||!items.length||items.length>60||items.some(s=>Array.from(s.title).length>200||Array.from(s.body).length>8000)){$('paste').setCustomValidity('Nội dung vượt giới hạn mẫu: 1–60 slide, 200 ký tự tiêu đề, 8.000 ký tự nội dung, tổng 40.000 ký tự. Không tự cắt nội dung.');$('paste').reportValidity();return}$('paste').setCustomValidity('');begin(items)};
$('generate').onclick=()=>{const n=Number($('count').value),t=$('topic').value.trim();if(!t||!$('audience').value.trim()||!Number.isInteger(n)||n<1||n>20){$('topic-status').textContent='Nhập chủ đề, người nghe và số slide hợp lệ (1–20).';return}topicDraft=Array.from({length:n},(_,i)=>slide(i===0?t:'Nội dung mẫu '+(i+1),'Ví dụ mẫu cho '+$('audience').value,'Ghi chú mẫu',i===0?'title':'content'));$('topic-list').textContent=topicDraft.map((x,i)=>(i+1)+'. '+x.title).join('\n');$('topic-status').textContent='Đề xuất mẫu; chưa áp dụng.';hide('topic-review',false)};
$('topic-error').onclick=()=>{topicDraft=null;hide('topic-review');$('topic-status').textContent='Mô phỏng provider không khả dụng; giữ nguyên nội dung, có thể thử lại.'};
$('reject-topic').onclick=()=>{topicDraft=null;hide('topic-review');$('topic-status').textContent='Đã bỏ qua đề xuất mẫu.'};
$('apply-topic').onclick=()=>{if(topicDraft)begin(topicDraft.map(s=>({...s})))};
$('file').onchange=()=>{const f=$('file').files[0];hide('import-review');$('import-status').textContent=f?(!/\.pptx$/i.test(f.name)||f.size>20*1024*1024?'Không hỗ trợ loại tệp hoặc vượt giới hạn mẫu.':'Chỉ kiểm tra metadata mẫu; chưa parse PPTX. Dùng bản nhập mẫu để review.'):'Chưa chọn tệp';};
$('sample-import').onclick=()=>{$('import-ack').checked=false;$('apply-import').disabled=true;$('import-status').textContent='Bản nhập mẫu, không trích xuất tệp thật.';hide('import-review',false)};
$('import-error').onclick=()=>{hide('import-review');$('import-status').textContent='Mô phỏng từ chối archive không hợp lệ; chưa tạo bản nháp.'};
$('cancel-import').onclick=()=>{hide('import-review');$('import-status').textContent='Đã hủy bản nhập mẫu.'};
$('import-ack').onchange=()=>{$('apply-import').disabled=!$('import-ack').checked};
$('apply-import').onclick=()=>{if($('import-ack').checked)begin([slide('Giới thiệu','Tiêu đề và văn bản','','title'),slide('Tính năng','Văn bản có thể chỉnh sửa'),slide('Kế hoạch','Bố cục mẫu')])};
for(const id of ['title','body','notes','template'])$(id).addEventListener(id==='template'?'change':'input',()=>{if(approved)return;current()[id]=$(id).value;mark();renderStage();const b=$('outline').children[selected];if(b)b.textContent=String(selected+1).padStart(2,'0')+' · '+(current().title||'Chưa đặt tiêu đề')});
$('add').onclick=()=>{if(approved||slides.length>=60)return;slides.splice(selected+1,0,slide('Slide mới'));selected++;mark();render()};
$('remove').onclick=()=>{if(approved||slides.length===1)return;slides.splice(selected,1);selected=Math.min(selected,slides.length-1);mark();render()};
function move(by){if(approved)return;const n=selected+by;if(n<0||n>=slides.length)return;[slides[selected],slides[n]]=[slides[n],slides[selected]];selected=n;mark();render()}
$('up').onclick=()=>move(-1);$('down').onclick=()=>move(1);$('prev').onclick=()=>{if(selected>0){selected--;render()}};$('next').onclick=()=>{if(selected+1<slides.length){selected++;render()}};
$('suggest').onclick=()=>demoSuggestion('condense');$('rewrite').onclick=()=>demoSuggestion('rewrite');
$('provider-error').onclick=()=>{suggestion=null;hide('comparison');$('ai-status').textContent='Mô phỏng lỗi provider · nội dung không thay đổi.';renderState()};
$('reject').onclick=dismiss;$('apply').onclick=()=>{if(!suggestion||suggestion.epoch!==editEpoch||suggestion.index!==selected||Array.from(suggestion.body).length>8000||Array.from(suggestion.notes).length>8000||!online||conflict||approved)return;current().body=suggestion.body;current().notes=suggestion.notes;suggestion=null;hide('comparison');$('ai-status').textContent='Đã áp dụng vào bản nháp mẫu; chưa duyệt.';mark();render()};
$('save').onclick=()=>{if(approved||!online||conflict||!valid()||!dirty)return;savedVersion++;dirty=false;renderState()};
$('offline').onclick=()=>{if(approved)return;online=!online;hide('approval');renderState()};
$('conflict').onclick=()=>{if(approved)return;conflict=true;hide('approval');renderState()};
$('resolve').onclick=()=>{conflict=false;mark();renderState()};
$('approve').onclick=()=>{if(!canApprove())return;$('ack').checked=false;$('confirm-approval').disabled=true;hide('approval',false);$('approval').scrollIntoView({block:'nearest'})};
$('ack').onchange=()=>{$('confirm-approval').disabled=!$('ack').checked||!canApprove()};
$('cancel-approval').onclick=()=>hide('approval');
$('confirm-approval').onclick=()=>{if(!canApprove()||!$('ack').checked)return;approved=true;hide('approval');render()};
$('clone').onclick=()=>{if(approved)begin(slides.map(s=>({...s})))};
$('reset').onclick=()=>location.reload();
source('manual');
