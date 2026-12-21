function doGet(e) {
  /* The new layout is served only by the separate TEST project (Script Property UI_VARIANT = 'v2'); ?ui=v1 there shows the classic screens. The live project never has the property. */
  const v2 = testCopy_() && !(e && e.parameter && e.parameter.ui === 'v1');
  const t = HtmlService.createTemplateFromFile(v2 ? 'IndexV2' : 'Index');
  let boot = 'null';
  try { boot = JSON.stringify(apiBootstrap()).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'); } catch (e) { boot = 'null'; }   // v165: no access, or any error: the page asks again and shows the message as before
  t.bootJson = boot;
  t.webUrl = v2 ? ScriptApp.getService().getUrl() : '';
  return t.evaluate()
    .setTitle('BFCL Recruitment CRM')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

function include(file) {
  return HtmlService.createHtmlOutputFromFile(file).getContent();
}
