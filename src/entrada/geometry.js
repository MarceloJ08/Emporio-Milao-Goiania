// Closed geometry is registered in the coordinate system of the approved photograph.
export function buildEntrance(width, height, photo, portrait) {
  const fit = Math.max(width / photo.naturalWidth, height / photo.naturalHeight);
  const pw = fit * photo.naturalWidth;
  const ph = fit * photo.naturalHeight;
  const side = portrait ? .051 : .081;
  const head = portrait ? .039 : 0;
  const hinge = pw * (.5 - side);
  const top = ph * (head - .5);
  const bottom = ph / 2;
  const focal = Math.max(width * 1.28, height * .95);
  const travel = focal * 1.035;
  const initialRoomScale = .88;
  const rearDistance = travel / (1 - initialRoomScale);
  const rearZ = focal - rearDistance;
  const rearFit = (rearDistance - travel) / focal;
  const rearX = width * rearFit / 2;
  const rearY = height * rearFit / 2;
  const thickness = Math.min(hinge * .072, ph * .041);
  const vertices = [];

  function quad(corners, rect, material, leaf = 0) {
    const [u0,v0,u1,v1] = rect;
    const uvs = [[u0,v0],[u1,v0],[u1,v1],[u0,v1]];
    for (const i of [0,1,2,0,2,3]) vertices.push(...corners[i], ...uvs[i], material, leaf);
  }

  function panel(x0, y0, x1, y1, z, material, leaf = 0) {
    quad([[x0,y0,z],[x1,y0,z],[x1,y1,z],[x0,y1,z]],
      [x0/pw+.5,y0/ph+.5,x1/pw+.5,y1/ph+.5], material, leaf);
  }

  const rear = [[-rearX,-rearY,rearZ],[rearX,-rearY,rearZ],
    [rearX,rearY,rearZ],[-rearX,rearY,rearZ]];
  // Side jambs, soffit and sill continue from the front frame to the rear wall.
  // The rear rectangle projects to exactly the same bounds as the live HTML viewport.
  const front = [[-hinge,top,0],[hinge,top,0],[hinge,bottom,0],[-hinge,bottom,0]];
  quad([front[0],front[1],rear[1],rear[0]], [side,.006,1-side,.034], 4);
  quad([front[3],front[2],rear[2],rear[3]], [side,.978,1-side,.999], 4);
  for (const sign of [-1,1]) {
    const h = sign * hinge;
    const rim = sign < 0 ? side : 1-side;
    panel(sign*pw/2,-ph/2,h,bottom,0,0);
    quad([[h,top,0],[sign*rearX,-rearY,rearZ],[sign*rearX,rearY,rearZ],[h,bottom,0]],
      [rim,head,rim-sign*.032,1], 4);
    panel(h,top,0,bottom,0,1,sign);
    panel(h,top,0,bottom,-thickness,3,sign);
    // The lock edge has its own grain coordinates and catches the interior lamp.
    quad([[0,top,0],[0,top,-thickness],[0,bottom,-thickness],[0,bottom,0]],
      [.5+sign*.003,head,.5+sign*.021,1], 2,sign);
    quad([[h,top,0],[0,top,0],[0,top,-thickness],[h,top,-thickness]],
      [rim,head,.5,head+.012],2,sign);
    quad([[h,bottom,0],[0,bottom,0],[0,bottom,-thickness],[h,bottom,-thickness]],
      [rim,.982,.5,1],2,sign);
  }
  if (head > 0) panel(-hinge,-ph/2,hinge,top,0,0);
  quad(rear,[0,0,1,1],5);

  const logoWidth = portrait ? Math.min(.79*width, .55*height) : Math.min(.48*width,.87*height,780);
  const logoHeight = logoWidth * .314;
  const centerY = Math.min(height*(portrait ? -.135 : -.12), ph*(portrait ? -.086 : -.032) - logoHeight/2);
  const markBox = [.5-logoWidth/(2*pw), .5+(centerY-logoHeight/2)/ph, logoWidth/pw, logoHeight/ph];
  return {width,height, focal,travel,rearDistance,hinge,thickness,markBox,vertices:new Float32Array(vertices)};
}
