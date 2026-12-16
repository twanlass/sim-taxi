import json,struct,sys,numpy as np
from PIL import Image,ImageDraw
d=open(sys.argv[1],'rb').read()
assert d[:4]==b'RRSC'; n=struct.unpack('<I',d[8:12])[0]
h=json.loads(d[12:12+n]); blob=memoryview(d)[12+n:]
f=lambda off,cnt,dt=np.float32: np.frombuffer(blob,dt,cnt,off)
V=np.array(h['camera']['view']).reshape(4,4).T; P=np.array(h['camera']['projection']).reshape(4,4).T
VP=P@V; W,H=[x*2 for x in h['viewport']]
sun=np.array(h['sun']['direction'])
polys=[]
for dr in h['draws']:
  if dr['opacity']<0.05: continue
  g=h['geometries'][dr['geometry']]
  p=f(g['position'],g['vertices']*3).reshape(-1,3); nr=f(g['normal'],g['vertices']*3).reshape(-1,3)
  c=f(g['color'],g['vertices']*3).reshape(-1,3); I=f(g['index'],g['indices'],np.uint32).reshape(-1,3)
  Wm=np.array(dr['world']).reshape(4,4).T
  mats=[Wm]
  if dr['instances']:
    im=f(dr['instanceMatrix'],dr['instances']*16).reshape(-1,4,4).transpose(0,2,1)
    mats=[Wm@m for m in im]
    ic=f(dr['instanceColor'],dr['instances']*3).reshape(-1,3) if 'instanceColor' in dr else None
  for k,M in enumerate(mats):
    hp=np.c_[p,np.ones(len(p))]@M.T; wn=nr@M[:3,:3].T; wn/=np.linalg.norm(wn,axis=1,keepdims=True)+1e-9
    cl=hp@VP.T; ndc=cl[:,:3]/cl[:,3:]
    base=np.array(dr['color'])*(ic[k] if dr['instances'] and ic is not None else 1)
    lam=0.45+0.7*np.clip(wn@sun,0,1)
    col=np.clip(c*base*lam[:,None],0,1)
    t=ndc[I]; 
    keep=(np.abs(t[:,:,0])<1.2).any(1)&(np.abs(t[:,:,1])<1.2).any(1)
    for tri,ii in zip(t[keep],I[keep]):
      polys.append((tri[:,2].mean(),[((x+1)*W/2,(1-y)*H/2) for x,y,_ in tri],tuple((col[ii].mean(0)**(1/2.2)*255).astype(int))))
polys.sort(key=lambda q:-q[0])
im=Image.new('RGB',(W,H),(140,190,230)); dw=ImageDraw.Draw(im)
for _,pts,cc in polys: dw.polygon(pts,fill=cc)
im.save(sys.argv[2]); print(len(polys),'tris drawn')
