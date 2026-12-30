  var d = app.documents.add(2048, 1536, 72, TITLE, NewDocumentMode.RGB, DocumentFill.WHITE);
  var markerLayer = d.artLayers.add();
  markerLayer.name = "定位标记";
  var colors = [
    [255, 0, 0], [0, 180, 0], [0, 0, 255], [255, 220, 0], [20, 20, 20]
  ];
  // 5x5 deterministic 6x6 markers across the whole canvas
  for (var gy = 0; gy < 5; gy++) {
    for (var gx = 0; gx < 5; gx++) {
      var x = 137 + gx * 430, y = 211 + gy * 280;
      var c = new SolidColor();
      var rgb = colors[(gx + gy) % colors.length];
      c.rgb.red = rgb[0]; c.rgb.green = rgb[1]; c.rgb.blue = rgb[2];
      d.selection.select([[x, y], [x + 6, y], [x + 6, y + 6], [x, y + 6]]);
      d.selection.fill(c);
    }
  }
  // exact corner markers of the test rect (137,211) & (649,529)
  var red = new SolidColor(); red.rgb.red = 255; red.rgb.green = 0; red.rgb.blue = 0;
  d.selection.select([[137,211],[143,211],[143,217],[137,217]]); d.selection.fill(red);
  d.selection.select([[644,524],[650,524],[650,530],[644,530]]); d.selection.fill(red);
  d.selection.deselect();
  // irregular feathered selection with a hole
  d.selection.select([[137,211],[650,211],[650,530],[137,530]], SelectionType.REPLACE, 0, false);
  d.selection.select([[300,300],[420,300],[420,420],[300,420]], SelectionType.DIMINISH, 0, false);
  d.selection.feather(6);
