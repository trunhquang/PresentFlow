import 'models.dart';
import 'authoring.dart';

const pptxMime='application/vnd.openxmlformats-officedocument.presentationml.presentation';
const pptxMaxBytes=20*1024*1024;
const pptxEnabled=bool.fromEnvironment('PF_NATIVE_PPTX_IMPORT_ENABLED');
const importWarningLabels=<String,String>{
  'TEXT_ONLY':'Chỉ trích xuất văn bản.','LAYOUT_NOT_PRESERVED':'Không giữ nguyên bố cục.',
  'FONTS_NOT_PRESERVED':'Không giữ nguyên font và theme.','MEDIA_NOT_IMPORTED':'Không nhập hình ảnh hoặc video.',
  'CHARTS_NOT_RENDERED':'Không tái tạo biểu đồ.','SMARTART_NOT_RENDERED':'Không tái tạo SmartArt.',
  'ANIMATION_TRANSITION_NOT_IMPORTED':'Không giữ animation/transition.',
  'TITLE_INFERRED':'Tiêu đề được suy luận.','TITLE_GENERATED':'Đã tạo tiêu đề dự phòng.',
  'NO_EDITABLE_TEXT':'Không có văn bản chỉnh sửa được.','HIDDEN_SLIDE_REVIEW':'Slide ẩn cần kiểm tra.',
  'ALTERNATE_CONTENT_NOT_IMPORTED':'Không nhập nội dung thay thế.','COMMENTS_NOT_IMPORTED':'Không nhập bình luận.',
  'EMBEDDED_FONTS_NOT_IMPORTED':'Không nhập font nhúng.','NON_BODY_NOTES_NOT_IMPORTED':'Không nhập ghi chú ngoài body.',
  'TABLE_CHART_LAYOUT_NOT_PRESERVED':'Không giữ định dạng bảng/biểu đồ.'
};
List<String> _warnings(Object? raw){
  final rows=list(raw,string);
  if(rows.length>importWarningLabels.length||rows.toSet().length!=rows.length||rows.any((w)=>!importWarningLabels.containsKey(w)))invalid();
  return rows;
}
class ImportedSlide{
  final EditSlide slide;
  final List<String> warnings;
  const ImportedSlide(this.slide,this.warnings);
  factory ImportedSlide.parse(Object? raw,int ordinal){
    final j=object(raw,['slideId','ordinal','title','body','speakerNotes','template','warnings']);
    if(j['slideId']!=null||j['ordinal']!=ordinal)invalid();
    final s=EditSlide(key:'import-'+ordinal.toString(),id:null,title:string(j['title']),body:string(j['body']),notes:string(j['speakerNotes']),template:string(j['template']));
    if(!s.valid||!['title','content'].contains(s.template))invalid();
    return ImportedSlide(s,_warnings(j['warnings']));
  }
}
class ImportCandidate{
  final String id,revisionId;
  final int sourceVersion;
  final DateTime expiresAt;
  final List<String> warnings;
  final List<ImportedSlide> slides;
  const ImportCandidate(this.id,this.revisionId,this.sourceVersion,this.expiresAt,this.warnings,this.slides);
  static ImportCandidate? parse(Object? raw,String revisionId){
    final envelope=object(raw,['candidate']);if(envelope['candidate']==null)return null;
    final j=object(envelope['candidate'],['importId','revisionId','sourceDraftVersion','expiresAt','warnings','slides']);
    if(uuid(j['revisionId'])!=revisionId)invalid();
    final v=positive(j['sourceDraftVersion']),warnings=_warnings(j['warnings']);
    if(v>2147483647||!['TEXT_ONLY','LAYOUT_NOT_PRESERVED','FONTS_NOT_PRESERVED'].every(warnings.contains))invalid();
    if(j['slides'] is! List)invalid();
    final rows=j['slides'] as List;
    if(rows.isEmpty||rows.length>60)invalid();
    return ImportCandidate(uuid(j['importId']),revisionId,v,time(j['expiresAt']),warnings,List.unmodifiable([for(var i=0;i<rows.length;i++)ImportedSlide.parse(rows[i],i+1)]));
  }
  bool get expired=>!expiresAt.isAfter(DateTime.now());
}
