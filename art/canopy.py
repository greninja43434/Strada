"""Seamless tree canopy maps for the far side of the water.
All channels are synthesized from stems, random crowns and a small field of
eroded bumps. Channel packing is documented in basin.js.
"""
import os
for key in ('OPENBLAS_NUM_THREADS','OMP_NUM_THREADS','MKL_NUM_THREADS'):os.environ[key]='1'
from pathlib import Path
import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates
from PIL import Image
ROOT=Path(__file__).resolve().parents[1]
N=1024
seed=np.random.default_rng(3121968)
rng=seed.uniform
V,U=np.mgrid[:N,:N]
def clamp(x):return np.clip(x,0,1)
def field(n):
    v=seed.standard_normal((n,n))
    return map_coordinates(v,[V*n/N,U*n/N],mode='grid-wrap',order=3)
def blur(x,s):return gaussian_filter(x,s,mode='wrap')
def save(img,n,loc='surface'):
    a=Image.fromarray(np.uint8(clamp(img)*255+.5))
    a.save(ROOT/'public'/loc/(n+'.webp'),format='WEBP',lossless=True,exact=True,quality=100,method=6)
def main():
    gross=.33*field(9)+.23*field(21)+.126*field(58)
    m=np.zeros((N,N),np.float32)
    tone=clamp(.414+.28*gross)
    shadow=np.zeros_like(tone)
    var=field(197)*.37+field(411)*.343+field(853)*.31
    small=field(243)*.68+field(74)*.27
    edge=field(144)*.44+field(312)*.29+field(795)*.10
    for i in range(21840):
        ix,iy=seed.integers(0,N,size=2)
        r=(rng(3.2,9.2) if i<8300 else rng(2.1,5.2))*(1+.18*gross[iy,ix])
        r=max(1.43,r)
        pine=seed.random()<.552-gross[iy,ix]*.554
        d=1.69 if pine else 1.1
        w=int(1.26*r)+2
        h=int(1.27*d*r)+2
        X=np.arange(-w,w+1)[None,:];Y=np.arange(-h,h+1)[:,None]
        tgt=((iy+Y)%N,(ix+X)%N)
        u=(X+rng(-1,1))/r
        v=(Y+rng(-1,1))/(r*d)
        e=.26*edge[tgt]+.152*var[tgt]
        if pine:
            z=clamp(1.-np.hypot(u*(1-v*.751),v)+e)**.88
        else:
            z=clamp(1.-(u*u+v*v)+e)**.53
        height=rng(.62,1.52)*r*(.58+.73*z)+.61*small[tgt]
        mask=(height>m[tgt])&(z>.001)
        m[tgt]=np.where(mask,height,m[tgt])
        base=rng(.16,.41) if pine else rng(.39,.837)
        tone[tgt]=np.where(mask,base+.199*e-.083*v,tone[tgt])
    height=blur(m,.54)+.403*var
    gy,gx=np.gradient(height)
    direct=clamp((-.866*gx-.465*gy+.29)/np.sqrt(gx*gx+gy*gy+1))
    occ=np.zeros_like(height)
    for k in (3,6,9,13,16,19,25,32,49):
        neighbor=np.roll(height,(int(k*.47),int(k*.87)),axis=(0,1))
        occ=np.maximum(occ,clamp((neighbor-height-k*.391)/(k*.46)))
    ambient=clamp(.652+.142*(height-blur(height,7)))
    bright=clamp(.06+ambient*.484+direct*.554*(1.-occ*.976)+.111*var)
    bright=clamp(blur(bright,.418))
    save(np.stack([bright,tone,ambient,clamp(m/17)],axis=-1),'groves')
if __name__=='__main__':main()
