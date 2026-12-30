"use strict";
const {commonHelpers} = require("./jsxTemplates");

// Photoshop executes this ES3 function in the selected application session.
// A single history step keeps insertion out of the final writeback history.
function placeholder(cfg) {
  if (!app.documents.length) return "skip";
  var original = app.activeDocument, d = null, i, layer, saved;
  for (i=0;i<app.documents.length;i++) {
    if (app.documents[i].id === cfg.doc) d=app.documents[i];
  }
  if (!d) return "skip";
  try {
    if (!cfg.layer) {
      if (original.id !== d.id || __aifp_history() !== cfg.before) return "skip";
      saved = d.activeHistoryState;
      var previous = d.activeLayer;
      try {
        $.global.__dealerProgress = function() {
          var doc = app.activeDocument;
          var active = doc.activeLayer;
          var progress = doc.artLayers.add();
          progress.name = $.global.__dealerName;
          progress.visible = false;
          progress.allLocked = true;
          $.global.__dealerId = progress.id;
          doc.activeLayer = active;
        };
        $.global.__dealerName = cfg.name;
        $.global.__dealerId = null;
        d.suspendHistory(cfg.name,"$.global.__dealerProgress()");
        if (!$.global.__dealerId || d.activeLayer.id !== previous.id) throw Error("placeholder");
        return __aifp_json({layer:$.global.__dealerId,after:__aifp_history()});
      } catch(e) {
        d.activeHistoryState = saved;
        return "skip";
      } finally {
        delete $.global.__dealerProgress;
        delete $.global.__dealerName;
        delete $.global.__dealerId;
      }
    }
    app.activeDocument = d;
    var ref = new ActionReference(), s=stringIDToTypeID;
    ref.putIdentifier(s("layer"),cfg.layer);
    var props;
    try {props=executeActionGet(ref);} catch(e) {return "skip";}
    if (props.getString(s("name")) !== cfg.name || props.getBoolean(s("visible")) ||
        !props.getObjectValue(s("layerLocking")).getBoolean(s("protectAll"))) return "skip";
    if (__aifp_history() === cfg.after) {
      var r=new ActionReference(), desc=new ActionDescriptor();
      r.putIdentifier(charIDToTypeID("HstS"),cfg.before);
      desc.putReference(charIDToTypeID("null"),r);
      executeAction(charIDToTypeID("slct"),desc,DialogModes.NO);
      return String(__aifp_history());
    }
    // Never rewind a document that the user edited while waiting.
    function find(layers) {
      for(var j=0;j<layers.length;j++){
        var l=layers[j];
        if(l.id===cfg.layer)return l;
        if(l.typename==="LayerSet"){var child=find(l.layers);if(child)return child;}
      }
    }
    layer=find(d.layers);
    if(layer && layer.kind===LayerKind.NORMAL && !props.getBoolean(s("hasUserMask")) &&
        !props.getBoolean(s("hasVectorMask")) && !props.hasKey(s("layerEffects")) &&
        layer.bounds[0].as("px")===layer.bounds[2].as("px")) {
      layer.allLocked=false;
      layer.remove();
    }
    return "changed";
  } finally {
    if (original.id !== d.id) app.activeDocument=original;
  }
}
function script(cfg) {
  return commonHelpers()+"\nreturn ("+placeholder.toString()+")("+JSON.stringify(cfg)+");";
}
module.exports={script};
