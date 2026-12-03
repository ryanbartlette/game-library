// ============================================================================
// RAD RALLY · STAGE · a point-to-point dirt road built from a list of corners, and the ground around it.
// Pure maths (no three.js), so it can be checked outside the browser too.
//   · the road's centre line is sampled every metre: x, z, heading, height, distance
//   · height(x,z) is the ground anywhere: the road's own level near the road, rolling hills away from it
//   · nearest(x,z,hint) finds the closest point of the road (fast near a hint index)
// Units are metres. Heading follows the car: forward = (-sin h, -cos h); a right-hander makes h smaller.
// ============================================================================

// [length (m), turn (degrees, + = right)]. Corners blend in and out over ~24 m so nothing kinks.
export const STAGES={
 dirt1:{name:'DIRT TEST STAGE',sub:'FOREST DIRT · POINT TO POINT',seed:7,width:7.4,segs:[
  [70,0],[90,32],[60,0],[60,-52],[40,0],[50,64],[34,-58],[110,0],[90,-24],[60,0],
  [46,118],[60,0],[70,-78],[40,48],[120,0],[90,40],[50,0],[42,-104],[70,0],[100,-30],
  [60,58],[80,0],[50,-72],[46,88],[130,0],[70,34],[60,-44],[40,0],[46,132],[80,0],
  [90,-50],[60,28],[130,0]]}};

const smooth01=t=>{t=Math.max(0,Math.min(1,t));return t*t*(3-2*t)};

// small deterministic value noise (hills, bumps, tree spots)
function makeNoise(seed){
 const P=new Uint8Array(512);let s=seed*2654435761>>>0;const r=()=>(s=(1664525*s+1013904223)>>>0)/4294967296;
 const p=[...Array(256).keys()];for(let i=255;i>0;i--){const j=Math.floor(r()*(i+1));[p[i],p[j]]=[p[j],p[i]]}for(let i=0;i<512;i++)P[i]=p[i&255];
 const h=(x,y)=>P[P[x&255]+(y&255)]/255*2-1;
 const n=(x,y)=>{const xi=Math.floor(x),yi=Math.floor(y),xf=x-xi,yf=y-yi,u=xf*xf*(3-2*xf),v=yf*yf*(3-2*yf);
  const a=h(xi,yi),b=h(xi+1,yi),c=h(xi,yi+1),d=h(xi+1,yi+1);return a+(b-a)*u+(c-a)*v+(a-b-c+d)*u*v};
 const fbm=(x,y,o=4)=>{let t=0,a=1,f=1,m=0;for(let i=0;i<o;i++){t+=n(x*f+i*17.3,y*f-i*9.1)*a;m+=a;a*=.5;f*=2.03}return t/m};
 return {n,fbm,rand:r};
}

export function buildStage(id='dirt1'){
 const S=STAGES[id],N0=makeNoise(S.seed);
 // ---- curvature along the road, then smoothed (clothoid-like entries and exits)
 const k=[];for(const [len,deg] of S.segs){const c=(deg*Math.PI/180)/len;for(let i=0;i<len;i++)k.push(c)}
 const B=12,ks=k.map((_,i)=>{let t=0,n=0;for(let j=i-B;j<=i+B;j++){const w=B+1-Math.abs(j-i);t+=(k[Math.max(0,Math.min(k.length-1,j))])*w;n+=w}return t/n});
 // ---- integrate: one sample per metre
 const L=ks.length,X=new Float32Array(L+1),Z=new Float32Array(L+1),H=new Float32Array(L+1),Y=new Float32Array(L+1),K=new Float32Array(L+1);
 let x=0,z=0,h=0;for(let i=0;i<=L;i++){X[i]=x;Z[i]=z;H[i]=h;K[i]=ks[Math.min(L-1,i)];if(i<L){h-=ks[i];x+=-Math.sin(h);z+=-Math.cos(h)}}
 // gentle climbs and dips (no crests sharp enough to jump: jumps come later)
 for(let i=0;i<=L;i++)Y[i]=7*Math.sin(i/260+.4)+3.2*Math.sin(i/110+1.7)+1.4*Math.sin(i/53+.2);
 // ---- nearest-sample field: an 8 m grid over the whole map holding the closest road sample, stamped outward from the
 // road once at load, so any spot's nearest road point is one lookup plus a short local search
 let minX=1e9,maxX=-1e9,minZ=1e9,maxZ=-1e9;for(let i=0;i<=L;i++){minX=Math.min(minX,X[i]);maxX=Math.max(maxX,X[i]);minZ=Math.min(minZ,Z[i]);maxZ=Math.max(maxZ,Z[i])}
 const C=8,M=220,ox=minX-M,oz=minZ-M,GW=Math.ceil((maxX-minX+2*M)/C)+1,GH=Math.ceil((maxZ-minZ+2*M)/C)+1;
 const gIdx=new Int32Array(GW*GH).fill(-1),gD=new Float32Array(GW*GH).fill(1e18),R=Math.ceil(M/C)+2;
 for(let i=0;i<=L;i+=2){const cx=Math.round((X[i]-ox)/C),cz=Math.round((Z[i]-oz)/C);
  for(let b=Math.max(0,cz-R);b<=Math.min(GH-1,cz+R);b++)for(let a=Math.max(0,cx-R);a<=Math.min(GW-1,cx+R);a++){const wx=ox+a*C,wz=oz+b*C,d=(wx-X[i])**2+(wz-Z[i])**2,q=b*GW+a;if(d<gD[q]){gD[q]=d;gIdx[q]=i}}}
 const cellIdx=(px,pz)=>{const a=Math.max(0,Math.min(GW-1,Math.round((px-ox)/C))),b=Math.max(0,Math.min(GH-1,Math.round((pz-oz)/C)));const i=gIdx[b*GW+a];return i<0?0:i};
 const refine=(px,pz,i0)=>{let bi=i0,bd=1e18;for(let i=Math.max(0,i0-12);i<=Math.min(L,i0+12);i++){const d=(X[i]-px)**2+(Z[i]-pz)**2;if(d<bd){bd=d;bi=i}}return bi};
 // closest centre-line point: index, distance, signed offset (+ = right of the road), interpolated height and distance along
 function result(px,pz,i){const j=i<L?i:L-1,dx=X[j+1]-X[j],dz=Z[j+1]-Z[j];let u=((px-X[j])*dx+(pz-Z[j])*dz);
  if(u<0&&j>0){const j2=j-1,dx2=X[j]-X[j2],dz2=Z[j]-Z[j2],u2=((px-X[j2])*dx2+(pz-Z[j2])*dz2);if(u2>=0&&u2<=1)return pack(px,pz,j2,u2)}
  return pack(px,pz,j,Math.max(0,Math.min(1,u)))}
 function pack(px,pz,j,u){const cx=X[j]+(X[j+1]-X[j])*u,cz=Z[j]+(Z[j+1]-Z[j])*u,hh=H[j],rx=Math.cos(hh),rz=-Math.sin(hh);
  const off=(px-cx)*rx+(pz-cz)*rz;return {i:j,u,s:j+u,d:Math.hypot(px-cx,pz-cz),off,y:Y[j]+(Y[j+1]-Y[j])*u,h:hh}}
 function nearest(px,pz,hint){
  if(hint!=null&&hint>=0){let bi=hint,bd=1e18;for(let i=Math.max(0,hint-45);i<=Math.min(L,hint+45);i++){const d=(X[i]-px)**2+(Z[i]-pz)**2;if(d<bd){bd=d;bi=i}}
   if(bd<30*30&&bi>Math.max(0,hint-45)&&bi<Math.min(L,hint+45))return result(px,pz,bi)}
  return result(px,pz,refine(px,pz,cellIdx(px,pz)))}
 const W=S.width/2;
 // ---- the ground: road level across the road (a slight crown), a shallow shoulder dip, then rolling hills; on one side
 // the hillside rises and on the other it falls away, swapping sides along the road like a real forest road
 function groundAt(px,pz,n){const d=n.d,o=n.off;
  const crown=d<W?-.018*d*d/W:-.018*W-(d-W)*.01;
  const dip=-.32*smooth01((d-W)/1.2)*(1-smooth01((d-W-2.6)/2.2));
  const away=smooth01((d-W-2)/50);
  const side=Math.sin(n.s/310+.9)*Math.sign(o)*Math.min(1,Math.max(0,d-W)/60)*Math.min(70,Math.max(0,d-W))*.16;
  const hills=N0.fbm(px/180,pz/180,4)*26*smooth01((d-W-6)/140)+N0.fbm(px/38,pz/38,3)*2.4*away;
  return n.y+crown+dip+side*away+hills}
 function height(px,pz,hint){const n=nearest(px,pz,hint);return groundAt(px,pz,n)}
 // little bumps and ruts in the dirt (felt through the suspension, not a change of course)
 function bumps(px,pz){return N0.n(px*.55,pz*.55)*.035+N0.n(px*2.1+40,pz*2.1)*.012}
 const startS=40,finishS=L-45;
 return {id,name:S.name,sub:S.sub,width:S.width,length:L,X,Z,H,Y,K,nearest,height,groundAt,bumps,startS,finishS,noise:N0,bounds:{minX,maxX,minZ,maxZ}};
}
