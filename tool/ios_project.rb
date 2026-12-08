require 'xcodeproj'
root = File.expand_path('..', __dir__)
project = Xcodeproj::Project.open(File.join(root,'ios/Runner.xcodeproj'))
runner = project.targets.find { |t| t.name == 'Runner' }
group = project.main_group.find_subpath('Runner',false)
ref = group.files.find { |f| f.path == 'IncomingPlugin.swift' } || group.new_file('IncomingPlugin.swift')
runner.source_build_phase.add_file_reference(ref,true)
share = project.targets.find { |t| t.name == 'AZShare' }
unless share
  share = project.new_target(:app_extension,'AZShare',:ios,'15.0')
  share_group = project.main_group.new_group('AZShare','AZShare')
  share.source_build_phase.add_file_reference(share_group.new_file('ShareViewController.swift'))
  runner.add_dependency(share)
  embed = runner.new_copy_files_build_phase('Embed AZ Share Extension')
  embed.dst_subfolder_spec = '13'
  build_file = embed.add_file_reference(share.product_reference,true)
  build_file.settings = {'ATTRIBUTES'=>['RemoveHeadersOnCopy']}
end
runner.build_configurations.each do |config|
  config.build_settings['CODE_SIGN_ENTITLEMENTS']='Runner/AZ.entitlements'
  config.build_settings['IPHONEOS_DEPLOYMENT_TARGET']='15.0' if config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'].to_f < 15
end
app_id = runner.build_configurations.first.build_settings['PRODUCT_BUNDLE_IDENTIFIER']
share.build_configurations.each do |config|
  config.build_settings.merge!({'PRODUCT_BUNDLE_IDENTIFIER'=>"#{app_id}.AZShare",'INFOPLIST_FILE'=>'AZShare/Info.plist','CODE_SIGN_ENTITLEMENTS'=>'AZShare/AZ.entitlements','SWIFT_VERSION'=>'5.0','SKIP_INSTALL'=>'YES','MARKETING_VERSION'=>'0.1.0','CURRENT_PROJECT_VERSION'=>'1','APPLICATION_EXTENSION_API_ONLY'=>'YES'})
end
project.save
