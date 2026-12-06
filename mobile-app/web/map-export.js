/* Recompose an entire floor and its saved overlays; never capture the viewport. */
(function (root) {
  'use strict';
  var NS='http://www.w3.org/2000/svg', busy=false, lastDiagnostics=null;
  function failure(message,code){var error=new Error(message);error.code=code||'export_failed';return error;}
  function cancelled(options){if(options.signal&&options.signal.aborted)throw failure('已取消导出','cancelled');}
  // Every asynchronous stage observes cancellation itself. A decoder or encoder
  // callback arriving later must not restart an abandoned export.
  function operation(options,start){
    return new Promise(function(resolve,reject){
      var signal=options&&options.signal,settled=false,failed=false,dispose=null;
      function finish(error,value){
        if(settled)return;settled=true;failed=!!error;
        if(signal)signal.removeEventListener('abort',abort);
        var cleanup=dispose;dispose=null;if(cleanup)cleanup(!!error);
        if(error)reject(error);else resolve(value);
      }
      function abort(){finish(failure('已取消导出','cancelled'));}
      if(signal&&signal.aborted){abort();return;}
      if(signal)signal.addEventListener('abort',abort,{once:true});
      try{var cleanup=start(function(value){finish(null,value);},function(error){finish(error);});if(settled){if(cleanup)cleanup(failed);}else dispose=cleanup;}catch(error){finish(error);}
    });
  }
  function wait(value,options){return operation(options,function(resolve,reject){Promise.resolve(value).then(resolve,reject);});}
  function delay(ms,options){return operation(options,function(resolve){var timer=root.setTimeout(resolve,ms);return function(){root.clearTimeout(timer);};});}
  function loadImage(image,src,options,timeout,message){
    return operation(options,function(resolve,reject){
      var timer=root.setTimeout(function(){reject(failure(message));},timeout);
      image.onload=function(){resolve();};image.onerror=function(){reject(failure('地图图片无法解码，请重新加载地图后重试'));};try{image.src=src;}catch(error){reject(failure('地图图片无法解码，请重新加载地图后重试'));}
      return function(failed){root.clearTimeout(timer);image.onload=image.onerror=null;if(failed)image.src='';};
    });
  }
  function progress(options,value){if(typeof options.onProgress==='function')options.onProgress(value);}
  function dimensions(box,longEdge){
    if(!Array.isArray(box)||box.length!==4||!box.every(Number.isFinite)||!(box[2]>0&&box[3]>0))throw failure('地图导出画布无效');
    longEdge=Number(longEdge||4096);if(longEdge!==4096&&longEdge!==6144)throw failure('请选择 4096 或 6144 像素清晰度');
    var ratio=longEdge/Math.max(box[2],box[3]),width=Math.max(1,Math.round(box[2]*ratio)),height=Math.max(1,Math.round(box[3]*ratio));
    if(width*height>24*1024*1024)throw failure('导出图片尺寸过大，请选择 4096 像素');return {width:width,height:height};
  }
  function element(doc,name,attrs,parent){var node=doc.createElementNS(NS,name);Object.keys(attrs).forEach(function(key){node.setAttribute(key,String(attrs[key]));});if(parent)parent.appendChild(node);return node;}
  function sameMap(engine,state){var current=engine&&engine.getState();if(!current||current.mapId!==state.mapId||current.planId!==state.planId||(state.sourceGeneration!==undefined&&current.sourceGeneration!==state.sourceGeneration))throw failure('地图来源已改变，请重新选择楼层导出','source_changed');}
  function appendTacticalLayers(svg,box,drawings,annotations,points,markerSize){
    var doc=svg.ownerDocument;
    var background=element(doc,'rect',{x:box[0],y:box[1],width:box[2],height:box[3],fill:'#10151b'});svg.insertBefore(background,svg.firstChild);
    var ink=element(doc,'g',{'data-export-layer':'drawings'},svg);
    (drawings.strokes||[]).forEach(function(stroke){
      // Pressure ink reuses the renderer's own segment geometry: one source, no
      // second export implementation. Ink without pressure keeps the original
      // concatenation (no toFixed) so its output stays byte-identical.
      var inkApi=root.MobileMapDrawings;
      if(inkApi&&typeof inkApi.hasPressure==='function'&&typeof inkApi.inkSegments==='function'&&inkApi.hasPressure(stroke)){
        var group=element(doc,'g',{'data-stroke-id':stroke.id,'data-segmented':'1',fill:'none',stroke:stroke.color,'stroke-linecap':'round','stroke-linejoin':'round'},ink);
        inkApi.inkSegments(stroke,box).forEach(function(segment){element(doc,'path',{d:segment.d,'stroke-width':segment.width},group);});
        return;
      }
      var d=stroke.points.map(function(point,index){return(index?'L':'M')+(box[0]+point[0]*box[2])+','+(box[1]+point[1]*box[3]);}).join(' ');
      if(stroke.points.length===1)d+=' l0.001,0';
      element(doc,'path',{d:d,fill:'none',stroke:stroke.color,'stroke-width':stroke.width*box[2],'stroke-linecap':'round','stroke-linejoin':'round','data-stroke-id':stroke.id},ink);
    });
    if(!root.MobileMapAnnotations||typeof root.MobileMapAnnotations.renderExport!=='function')throw failure('标注导出组件缺失，请重新加载');
    svg.appendChild(root.MobileMapAnnotations.renderExport(annotations,doc,box,{host:root,referenceWidth:1280}));
    var markers=element(doc,'g',{'data-export-layer':'markers'},svg),radius=Math.max(box[2],box[3])*(markerSize||.004);
    (points||[]).forEach(function(marker){element(doc,'circle',{cx:marker.x,cy:marker.y,r:radius,fill:'#f04452',stroke:'#ffffff','stroke-width':radius*.28},markers);});
    // Match the interactive map: completed ink covers tactical symbols and dots.
    svg.appendChild(ink);
  }
  function renderPlanFloor(svg,box,map,floor,markers){
    if(!svg)svg=root.document.createElementNS(NS,'svg');
    svg.removeAttribute('class');svg.removeAttribute('style');
    svg.setAttribute('width','100%');svg.setAttribute('height','100%');
    svg.setAttribute('viewBox',box.join(' '));svg.setAttribute('preserveAspectRatio','xMidYMid meet');
    svg.setAttribute('aria-hidden','true');
    var ink=map.drawings.floors.find(function(row){return row.floor===floor;}).document;
    var icons=map.annotations.floors.find(function(row){return row.floor===floor;}).document;
    appendTacticalLayers(svg,box,ink,{records:icons.records,ownerColors:map.annotations.palette.colors},markers,.008);
    return svg;
  }
  async function composeFloor(engine,floor,options){
    options=options||{};cancelled(options);
    if(!engine||typeof engine.configureFloorSvg!=='function')throw failure('地图导出组件未准备完成');
    var state=Object.assign({},engine.getState());floor=Number(floor);
    if(!state.mapId||!Array.isArray(state.availableFloors)||state.availableFloors.indexOf(floor)<0)throw failure('请选择有效楼层');
    // Configure the detached floor before waiting, preserving the chosen layer settings.
    var svg=engine.configureFloorSvg(floor),box=svg.getAttribute('viewBox').trim().split(/[\s,]+/).map(Number),size=dimensions(box,options.longEdge);
    var snapshots=await wait(Promise.all([engine.getDrawingFloorSnapshot(floor),engine.getAnnotationFloorSnapshot(floor)]),options);
    sameMap(engine,state);cancelled(options);
    var drawings=snapshots[0],annotations=snapshots[1];
    [drawings,annotations].forEach(function(snapshot){if(snapshot.mapId&&snapshot.mapId!==state.mapId)throw failure('楼层标注读取期间地图已改变，请重试');});
    svg.setAttribute('width',size.width);svg.setAttribute('height',size.height);svg.setAttribute('preserveAspectRatio','xMidYMid meet');svg.removeAttribute('style');
    appendTacticalLayers(svg,box,drawings,annotations,state.markers);
    // SVG 1.1 href compatibility also covers older Android System WebViews.
    Array.prototype.forEach.call(svg.querySelectorAll('image'),function(image){var href=image.getAttribute('href');if(href&&!image.getAttributeNS('http://www.w3.org/1999/xlink','href'))image.setAttributeNS('http://www.w3.org/1999/xlink','xlink:href',href);});
    var serialized=new root.XMLSerializer().serializeToString(svg);
    return {svg:serialized,width:size.width,height:size.height,viewBox:box,mapId:state.mapId,floor:floor,strokes:(drawings.strokes||[]).length,annotations:(annotations.records||[]).length,markers:(state.markers||[]).length};
  }
  async function pngImage(href,frame,options){
    var image=new root.Image(),canvas=root.document.createElement('canvas');
    try{
      await loadImage(image,href,options,30000,'地图图层读取超时，请重试');
      cancelled(options);var w=image.naturalWidth,h=image.naturalHeight;if(!(w>0&&h>0))throw failure('地图图层尺寸无效');
      var maxEdge=Math.max(frame.width,frame.height),factor=Math.min(1,maxEdge/w,maxEdge/h,Math.sqrt((frame.width*frame.height)/(w*h)));
      canvas.width=Math.max(1,Math.round(w*factor));canvas.height=Math.max(1,Math.round(h*factor));
      var context=canvas.getContext('2d');if(!context)throw failure('地图图层转换内存不足，请使用 4096 像素重试');
      context.drawImage(image,0,0,canvas.width,canvas.height);var result=canvas.toDataURL('image/png');
      if(!/^data:image\/png;base64,/.test(result))throw failure('地图图层转换失败，请使用 4096 像素重试');return result;
    }finally{image.onload=image.onerror=null;image.src='';canvas.width=canvas.height=1;}
  }
  async function prepareRasterImages(frame,options){
    options=options||{};cancelled(options);var doc=new root.DOMParser().parseFromString(frame.svg,'image/svg+xml');
    if(doc.querySelector('parsererror'))throw failure('地图导出图层格式错误');
    var images=Array.prototype.slice.call(doc.querySelectorAll('image')),cache=new Map(),count=0;
    for(var i=0;i<images.length;i++){
      cancelled(options);var image=images[i],href=image.getAttribute('href')||image.getAttributeNS('http://www.w3.org/1999/xlink','href');
      if(!href||!/^data:image\/webp[;,]/i.test(href))continue;
      var converted=cache.get(href);if(!converted){converted=options.convertImage?await wait(options.convertImage(href,frame),options):await pngImage(href,frame,options);cancelled(options);if(!/^data:image\/png;base64,/.test(converted))throw failure('地图图层转换结果无效');cache.set(href,converted);}
      // Keep one large data URI instead of duplicating each full PNG in both
      // href forms. SVG 1.1 xlink is supported by old and current WebViews.
      image.removeAttribute('href');image.setAttributeNS('http://www.w3.org/1999/xlink','xlink:href',converted);count++;await delay(0,options);
    }
    return Object.assign({},frame,{svg:new root.XMLSerializer().serializeToString(doc.documentElement),rasterImages:count});
  }
  async function rasterize(frame,options){
    options=options||{};cancelled(options);
    if(!root.Blob||!root.URL||!root.URL.createObjectURL)throw failure('当前 WebView 不支持高清图片导出，请更新系统 WebView');
    // Decode WebP layers as PNG before SVG rasterization. This avoids missing
    // artwork in SVG image decoders with incomplete nested WebP support.
    frame=await prepareRasterImages(frame,options);cancelled(options);
    var blob=new root.Blob([frame.svg],{type:'image/svg+xml;charset=utf-8'}),url=root.URL.createObjectURL(blob),canvas=root.document.createElement('canvas'),image=new root.Image();
    try{
      await loadImage(image,url,options,60000,'地图图片生成超时，请使用 4096 像素重试');
      cancelled(options);canvas.width=frame.width;canvas.height=frame.height;
      var context=canvas.getContext('2d',{alpha:false});if(!context)throw failure('手机暂时无法创建导出画布，请使用 4096 像素重试');
      context.fillStyle='#10151b';context.fillRect(0,0,frame.width,frame.height);context.drawImage(image,0,0,frame.width,frame.height);
      var png=await operation(options,function(resolve,reject){
        var timer=root.setTimeout(function(){reject(failure('图片编码超时，请使用 4096 像素重试'));},60000);
        try{canvas.toBlob(function(result){if(!result||result.size<64)reject(failure('图片生成失败，请使用 4096 像素重试'));else resolve(result);},'image/png');}catch(error){root.clearTimeout(timer);reject(failure('图片生成失败，请检查可用内存后重试'));}
        return function(){root.clearTimeout(timer);};
      });
      if(png.type!=='image/png'||png.size>128*1024*1024)throw failure('图片超过导出容量，请使用 4096 像素重试');cancelled(options);return png;
    }finally{image.onload=image.onerror=null;image.src='';root.URL.revokeObjectURL(url);canvas.width=canvas.height=1;}
  }
  function bridgeCall(bridge,method,args){
    if(!bridge||typeof bridge[method]!=='function')throw failure('请在安卓 APP 中使用保存到相册功能');
    var result;try{result=JSON.parse(bridge[method].apply(bridge,args));}catch(error){throw failure('手机图片保存组件响应异常，请重试');}
    if(!result||!result.ok)throw failure(result&&result.error||'手机未能保存图片，请重试',result&&result.code);return result;
  }
  async function base64(blob,options){
    var buffer=blob.arrayBuffer?await wait(blob.arrayBuffer(),options):await operation(options,function(resolve,reject){var reader=new root.FileReader();reader.onload=function(){resolve(reader.result);};reader.onerror=function(){reject(failure('导出图片读取失败'));};reader.readAsArrayBuffer(blob);return function(failed){reader.onload=reader.onerror=null;if(failed&&reader.readyState===1)reader.abort();};});
    var bytes=new Uint8Array(buffer),parts=[];for(var index=0;index<bytes.length;index+=8192)parts.push(String.fromCharCode.apply(null,bytes.subarray(index,index+8192)));return root.btoa(parts.join(''));
  }
  async function savePng(png,frame,filename,options){
    options=options||{};var bridge=options.bridge||root.NativeImageExport,session=null,finishRequested=false;
    try{
      cancelled(options);var first=bridgeCall(bridge,'begin',[filename,frame.width,frame.height,png.size]);session=first.session;
      if(typeof session!=='string'||!session)throw failure('图片保存会话未建立');
      var deadline=Date.now()+180000,state=first;
      while(state.state==='awaiting_permission'){
        cancelled(options);if(Date.now()>deadline)throw failure('等待相册权限超时，请重新导出');
        progress(options,{phase:'permission',message:'请在系统提示中允许保存图片'});await delay(250,options);state=bridgeCall(bridge,'status',[session]);
      }
      if(state.state!=='receiving')throw failure(state.error||'未获得相册保存权限',state.code);
      var index=0,chunk=49152;
      for(var offset=0;offset<png.size;offset+=chunk){
        cancelled(options);var encoded=await base64(png.slice(offset,Math.min(png.size,offset+chunk)),options);cancelled(options);var ack=bridgeCall(bridge,'append',[session,index,encoded]);
        if(ack.nextIndex!==index+1)throw failure('图片传输顺序异常，请重新导出');index++;await delay(0,options);
      }
      finishRequested=true;state=bridgeCall(bridge,'finish',[session]);deadline=Date.now()+180000;
      while(state.state!=='complete'){
        cancelled(options);if(state.state==='failed'||state.state==='cancelled')throw failure(state.error||'图片未能保存到相册',state.code);
        if(Date.now()>deadline)throw failure('保存图片超时，请检查相册后重试');await delay(250,options);state=bridgeCall(bridge,'status',[session]);
      }
    }catch(error){
      if(!session)throw error;
      // A committed image cannot be cancelled. Android serializes commit and
      // cancel, so its response can carry the receipt missed by the last poll.
      var reply;
      try{reply=bridgeCall(bridge,'cancel',[session]);}catch(ignore){}
      if(!finishRequested||!reply||reply.state!=='complete')throw error;
      state=reply;
    }
    if((state.session && state.session!==session)||typeof state.uri!=='string'||!state.uri||typeof state.path!=='string'||!state.path)throw failure('相册保存未返回有效位置，请重试');
    return {floor:frame.floor,width:frame.width,height:frame.height,filename:filename,uri:state.uri,path:state.path};
  }
  function stamp(){var date=new Date();function n(v){return String(v).padStart(2,'0');}return date.getFullYear()+n(date.getMonth()+1)+n(date.getDate())+'-'+n(date.getHours())+n(date.getMinutes())+n(date.getSeconds());}
  async function exportFloors(engine,floors,options){
    options=options||{};if(busy)throw failure('已有图片正在导出，请等待完成');
    if(!Array.isArray(floors)||!floors.length)throw failure('请先选择需要导出的楼层');
    if(!options.bridge&&!root.NativeImageExport)throw failure('请在安卓 APP 中导出并保存到相册');
    var selected=[];floors.forEach(function(floor){var next=Number(floor);if(!Number.isFinite(next))throw failure('楼层编号无效');if(selected.indexOf(next)<0)selected.push(next);});
    var state=Object.assign({},engine.getState());selected.forEach(function(floor){if(state.availableFloors.indexOf(floor)<0)throw failure('导出楼层不存在');});
    var metadata=(root.MobileMapData&&root.MobileMapData.maps||[]).find(function(map){return map.id===state.mapId;});
    var floorLabels=(metadata&&Array.isArray(metadata.floors)?metadata.floors:[]).map(function(item){return {id:Number(item.id),label:String(item.label||'floor-'+item.id)};});
    var started=Date.now(), notify=options.onProgress;
    lastDiagnostics={mapId:state.mapId,longEdge:Number(options.longEdge||4096),startedAt:new Date(started).toISOString(),stages:[],success:false};
    options=Object.assign({},options,{onProgress:function(value){
      lastDiagnostics.stages.push({phase:value.phase,floor:value.floor,elapsedMs:Date.now()-started});
      if(typeof notify==='function')notify(value);
    }});
    busy=true;var results=[];
    try{
      var date=stamp();
      for(var index=0;index<selected.length;index++){
        cancelled(options);sameMap(engine,state);var floor=selected[index];
        progress(options,{phase:'compose',index:index+1,total:selected.length,floor:floor,message:'正在合成完整楼层 '+(index+1)+' / '+selected.length});
        var frame=await composeFloor(engine,floor,options);sameMap(engine,state);cancelled(options);
        lastDiagnostics.canvasBytes=frame.width*frame.height*4;
        progress(options,{phase:'render',index:index+1,total:selected.length,floor:floor,message:'正在生成 '+frame.width+' × '+frame.height+' PNG'});
        var png=options.rasterize?await wait(options.rasterize(frame,options),options):await rasterize(frame,options);sameMap(engine,state);cancelled(options);
        var floorName='floor-'+floor,entry=floorLabels.find(function(item){return item.id===floor;});if(entry)floorName=entry.label;
        floorName=floorName.replace(/[^a-z0-9_-]/ig,'-');
        var filename='R6-'+state.mapId+'-'+floorName+'-'+date+'-'+(index+1)+'.png';
        progress(options,{phase:'save',index:index+1,total:selected.length,floor:floor,message:'正在保存到相册 Pictures/R6Maps'});
        results.push(await savePng(png,frame,filename,options));png=null;frame=null;
      }
      progress(options,{phase:'complete',index:results.length,total:results.length,message:'已保存 '+results.length+' 张整层图片到相册 Pictures/R6Maps'});lastDiagnostics.success=true;return results;
    }catch(error){lastDiagnostics.error=error.code||'export_failed';error.partialResults=results.slice();throw error;}finally{lastDiagnostics.elapsedMs=Date.now()-started;lastDiagnostics.savedFloors=results.length;busy=false;if(root.dispatchEvent&&root.Event)root.dispatchEvent(new root.Event('r6-map-export-idle'));}
  }
  var api={composeFloor:composeFloor,renderPlanFloor:renderPlanFloor,prepareRasterImages:prepareRasterImages,rasterize:rasterize,savePng:savePng,exportFloors:exportFloors,dimensions:dimensions,isBusy:function(){return busy;},getLastDiagnostics:function(){return lastDiagnostics&&JSON.parse(JSON.stringify(lastDiagnostics));}};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.MobileMapExport=api;
})(typeof window!=='undefined'?window:globalThis);
