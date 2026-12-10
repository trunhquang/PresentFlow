import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:presentflow_mobile/infrastructure/api.dart';
import 'package:presentflow_mobile/domain/models.dart';

const uid='10000000-0000-0000-0000-000000000001';
void main(){
  test('native HTTPS policy: only explicit development loopback/emulator HTTP',(){
    expect(trustedOrigin('https://api.example.test').scheme,'https');
    for(final bad in ['http://api.example.test','http://127.0.0.1:3101','https://a:b@api.example.test','https://api.example.test/v1','https://api.example.test?x=y','ftp://api.example.test']){
      expect(()=>trustedOrigin(bad),throwsArgumentError);
    }
    expect(trustedOrigin('http://127.0.0.1:3101',allowDevelopmentHttp:true).port,3101);
    expect(trustedOrigin('http://10.0.2.2:3101',allowDevelopmentHttp:true).host,'10.0.2.2');
    expect(()=>trustedOrigin('http://192.168.1.10:3101',allowDevelopmentHttp:true),throwsArgumentError);
  });
  test('actual loopback HTTP: bearer, no redirects, strict response and bounded timeout',()async{
    final server=await HttpServer.bind(InternetAddress.loopbackIPv4,0);
    final base='http://127.0.0.1:${server.port}';
    var requests=0,mode='ok';
    final received=<String?>[];
    server.listen((r)async{
      requests++;received.add(r.headers.value('authorization'));
      final res=r.response;
      if(mode=='redirect'){
        res.statusCode=302;res.headers.set('location','$base/redirect-target');await res.close();return;
      }
      if(mode=='slow'){await Future<void>.delayed(const Duration(milliseconds:500));try{await res.close();}catch(_){}return;}
      res.headers.contentType=ContentType.json;
      if(mode=='denied'){
        res.statusCode=401;res.write(jsonEncode({'code':'UNAUTHORIZED','message':'do not expose arbitrary response'}));
      }else{
        res.write(jsonEncode({'kind':'user','userId':uid,'teacherEntitled':true,'expiresAt':DateTime.now().toUtc().add(const Duration(minutes:2)).toIso8601String(),if(mode=='extra')'secret':'private'}));
      }
      await res.close();
    });
    final api=PresentFlowApi(base,allowDevelopmentHttp:true,timeout:const Duration(milliseconds:250));
    try{
      final user=await api.authenticateTeacher('opaque.test.token');
      expect(user.kind,IdentityKind.teacher);expect(received.single,'Bearer opaque.test.token');
      mode='redirect';await expectLater(api.authenticateTeacher('opaque.test.token'),throwsA(isA<ApiFailure>().having((e)=>e.status,'status',302)));
      expect(requests,2);
      mode='extra';await expectLater(api.authenticateTeacher('opaque.test.token'),throwsFormatException);
      mode='denied';await expectLater(api.authenticateTeacher('opaque.test.token'),throwsA(isA<ApiFailure>().having((e)=>e.code,'code','UNAUTHORIZED')));
      mode='slow';await expectLater(api.authenticateTeacher('opaque.test.token'),throwsA(isA<ApiFailure>().having((e)=>e.code,'code','CONNECTION_LOST')));
      user.clear();await expectLater(api.workspace(user),throwsA(isA<ApiFailure>()));expect(requests,5);
    }finally{api.close();await server.close(force:true);}
  });
}
