import 'dart:io';
import 'package:integration_test/integration_test_driver_extended.dart';

Future<void> main() async {
  final dir=Directory(Platform.environment['PF_ANDROID_EVIDENCE']??'evidence-device');
  await dir.create(recursive:true);
  await integrationDriver(onScreenshot:(String name,List<int> bytes,[Map<String,Object?>? args])async{
    if(!RegExp(r'^[0-9A-Za-z_-]+$').hasMatch(name)||bytes.isEmpty)return false;
    await File('${dir.path}/$name.png').writeAsBytes(bytes,flush:true);
    return true;
  });
}
