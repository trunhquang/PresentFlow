import 'dart:async';
import '../domain/models.dart';
import '../infrastructure/api.dart';
import 'participant.dart';

/// One state machine per released slide. Draft edits never mutate a pending
/// payload. A transport failure always requires GET before another PUT.
class NoteDraft {
  Note? ack,conflict;
  String draft='';
  NoteWrite? pending;
  bool needsRead=true,busy=false;
  bool get dirty=>pending!=null||conflict!=null||ack!=null&&draft!=ack!.body;
  void edit(String value){
    if(ack==null||!validNote(value))throw ArgumentError('Note not loaded or invalid');
    draft=value;
  }
  void reconcile(Note remote){
    final old=ack;
    if(old!=null&&(remote.version<old.version||remote.version==old.version&&remote.body!=old.body))invalid();
    if(conflict!=null&&(remote.version<conflict!.version||remote.version==conflict!.version&&remote.body!=conflict!.body))invalid();
    needsRead=false;
    if(old==null){ack=remote;draft=remote.body;return;}
    final p=pending;
    if(p!=null){
      if(remote.version==p.expectedVersion+1&&remote.body==p.body){ack=remote;pending=null;conflict=null;return;}
      if(remote.version==p.expectedVersion&&remote.body==old.body)return;
      pending=null;conflict=remote;return;
    }
    if(conflict!=null){conflict=remote;return;}
    if(draft==old.body){ack=remote;draft=remote.body;return;}
    if(remote.version!=old.version)conflict=remote;
  }
  NoteWrite? beginSave(){
    if(needsRead||conflict!=null||ack==null||!dirty)return null;
    if(ack!.version==maxNoteVersion)throw const ApiFailure(409,'NOTE_VERSION_EXHAUSTED');
    return pending??=NoteWrite(draft,ack!.version);
  }
  void saved(Note remote){
    final p=pending;
    if(p==null||remote.version!=p.expectedVersion+1||remote.body!=p.body)invalid();
    ack=remote;pending=null;conflict=null;needsRead=false;
  }
  void failed()=>needsRead=true;
  void resolve({required bool keepDraft}){
    if(busy||conflict==null)return;
    final remote=conflict!;
    if(!keepDraft)draft=remote.body;
    ack=remote;conflict=null;pending=null;needsRead=false;
  }
  void clear(){ack=null;conflict=null;pending=null;draft='';needsRead=true;}
}
/// No auto-save timer in the data layer: F001-14 supplies debounce/UI. Each
/// sync is serialized per slide. Dispose with the participant controller.
class NotesStore {
  final ParticipantController session;
  final _entries=<String,NoteDraft>{};
  late final StreamSubscription<void> _sub;
  bool _closed=false,_wasReady=false;
  NotesStore(this.session){
    _wasReady=session.accessReady;
    _sub=session.changes.listen((_){
      if(session.terminal!=null){clear();return;}
      if(!_wasReady&&session.accessReady){for(final e in _entries.values){e.needsRead=true;}}
      _wasReady=session.accessReady;
    });
  }
  NoteDraft open(String id){
    if(_closed||!(session.snapshot?.allows(id)??false))throw const ApiFailure(403,'SLIDE_NOT_AVAILABLE');
    return _entries.putIfAbsent(id,NoteDraft.new);
  }
  bool get unsaved=>_entries.values.any((e)=>e.dirty);
  Future<void> sync(String id)async{
    final entry=open(id);
    if(entry.busy||!session.accessReady)return;
    entry.busy=true;
    bool valid()=>!_closed&&session.terminal==null&&identical(_entries[id],entry);
    try{
      if(entry.needsRead){
        final remote=await session.note(id);
        if(!valid())return;
        entry.reconcile(remote);
      }
      final write=entry.beginSave();
      if(write==null)return;
      final result=await session.saveNote(id,write);
      if(valid())entry.saved(result);
    }catch(e){
      if(!valid())return;
      entry.failed();
      if(e is ApiFailure&&e.code=='NOTE_VERSION_CONFLICT'&&session.accessReady){
        final remote=await session.note(id);
        if(valid())entry.reconcile(remote);
      }else{rethrow;}
    }finally{entry.busy=false;}
  }
  void clear(){for(final e in _entries.values){e.clear();}_entries.clear();}
  void dispose(){if(_closed)return;_closed=true;clear();unawaited(_sub.cancel());}
}
