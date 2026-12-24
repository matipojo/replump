export async function encodeReference({box,name,cap,region,canvas,blob,dataURL}) {
  let frame=region(box,320);
  for (let attempt=0;attempt<30;attempt++) {
    for (const quality of [.88,.7,.5,.32,.15,.03]) {
      const file=await blob(frame,quality);
      if (file.size<=cap) {
        return {name,box,data:await dataURL(file),bytes:file.size,width:frame.width,height:frame.height};
      }
    }
    if (frame.width===1 && frame.height===1) break;
    const next=canvas(Math.floor(frame.width*.78),Math.floor(frame.height*.78));
    next.getContext('2d').drawImage(frame,0,0,next.width,next.height);
    frame=next;
  }
  throw Error('Could not meet the byte budget');
}
