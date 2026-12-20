"""Seamless weathered rock data. No source photography.
The texture stores surface slope, cavity, mineral coverage and albedo.
"""
import os
for key in ('OPENBLAS_NUM_THREADS','MKL_NUM_THREADS','OMP_NUM_THREADS','NUMBA_NUM_THREADS'):os.environ[key]='1'
from pathlib import Path
import numpy as np
from PIL import Image
from numba import njit
from scipy import ndimage as ndi
from math import *
ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'public'/'surface'
rng=np.random.default_rng(7552)
N=1536
y,x=np.mgrid[:N,:N].astype(np.float32)/N
def clamp(t):
    return np.clip(t,0.,1.)
def noise(n,m=None,X=x,Y=y):
    m=m if m else n
    a=rng.standard_normal((m,n),dtype=np.float32)
    return ndi.map_coordinates(a,(Y*m,X*n),order=3,mode='grid-wrap')
def norm(v):
    return (v-v.mean())/v.std()
def fbm(n,c=5,p=.6,m=None,X=x,Y=y):
    m=m if m else n
    return norm(sum(noise(n*2**i,m*2**i,X,Y)*p**i for i in range(c)))
def grad(x,s):
    p,q=[(np.roll(x,1,axis=i)-np.roll(x,-1,axis=i))*s for i in [1,0]]
    return .5+.5*p/np.sqrt(1+p*p+q*q),.5-.5*q/np.sqrt(1+p*p+q*q)
@njit(cache=True)
def planes(u,v,candidates):
    m,n=candidates.shape[:2]
    h=np.empty_like(u);dist=np.empty_like(u)
    ids=np.empty_like(u)
    for j in range(u.shape[0]):
        for i in range(u.shape[1]):
            x=u[j,i]*n;y=v[j,i]*m
            a=floor(x);b=floor(y)
            first=1000.;second=1001.;height=0.;hx=0.;hy=0.;cell=0.
            for k in range(b-1,b+2):
                for l in range(a-1,a+2):
                    vals=candidates[k%m,l%n]
                    px=x-l-.5-vals[0]*.414;py=y-k-.5-vals[1]*.408
                    d=px*px+py*py
                    if d<first:
                        second=first;first=d
                        height=vals[2];hx=px*vals[3];hy=py*vals[4];cell=vals[5]
                    elif d<second:
                        second=d
            h[j,i]=.683*height+.84*hx+.716*hy
            dist[j,i]=sqrt(second)-sqrt(first)
            ids[j,i]=cell
    return h,dist,ids
def facets(cols,rows,X,Y):
    v=rng.uniform(-1,1,(rows,cols,6)).astype(np.float32)
    return planes(X,Y,v)
def horizon(field):
    # Multi-radius horizon visibility, higher on recessed fractures.
    cavity=np.zeros_like(field)
    for dx,dy in [(1,0),(-1,0),(0,1),(0,-1),(-1,-1),(1,-1),(-1,1),(1,1)]:
        occ=np.zeros_like(field)
        for offset in (1,3,7,17,39,75):
            k=np.roll(field,(offset*dy,offset*dx),(0,1))
            p=(k-field)/(offset*sqrt(dx*dx+dy*dy)+.47)
            occ=np.maximum(occ,p)
        cavity+=occ/np.sqrt(occ*occ+1.)
    return cavity*.125
def img(path,*channels):
    data=np.uint8(np.round(clamp(np.stack(channels,-1))*255))
    Image.fromarray(data).save(path,format='WEBP',lossless=True,exact=True,quality=100,method=6)
def make():
    X=x+.013*fbm(4,8,.561)+.00313*fbm(22,5,.654)
    Y=y+.015*fbm(3,8,.594)+.0023*fbm(19,5,.674)
    a,da,ia=facets(5,7,X,Y+X)
    b,db,ib=facets(12,9,X-Y,Y)
    c,dc,ic=facets(34,28,X+Y,Y)
    # Shear bands intersect joint planes at two dominant angles.
    strike=fbm(8,6,.52,29,X,Y+X)
    cracks=fbm(17,5,.562,8,X-Y,Y)
    chip=fbm(71,4,.85)
    macro=fbm(5,7,.62,5,X,Y)
    hue=fbm(7,7,.71)
    mica=fbm(23,5,.766,89,X,Y)
    shear=(strike+macro*.782)
    cutA=clamp(1.-da*8.46)**2.41
    cutB=clamp(1.-db*10.177)**2.84
    cutC=clamp(1.-dc*5.2)**3.65
    split=cutA*clamp(.65+.31*macro)+cutB*.827*clamp(.514+.37*strike)+cutC*.311
    joint=clamp(1.-abs(cracks*.923+strike*.227)*11.)**2*.32
    joint+=clamp(1.-abs(shear+.294*cracks)*7.)**2*.517*clamp(hue+.37)
    # Plane edges are slightly rounded from frost and erosion.
    h=(a*8.24+b*4.83+c*1.718+2.982*macro+2.284*strike+1.336*cracks)
    h+=np.tanh(shear*4.2)*1.971
    h-=11.62*split+7.328*joint
    h=ndi.gaussian_filter(h,1.31,mode='wrap')
    h+=.157*mica+.112*chip
    print('Horizon scan',flush=True)
    cavity=horizon(h)
    high=h-ndi.gaussian_filter(h,5.61,mode='wrap')
    vein=clamp(1.-abs(cracks*.61+macro*.6+.062*chip)*9.1)**1.68*clamp(.573-hue*.661)
    g=sqrt(.2)*np.abs(mica)
    neutral=.52+ia*.043+ib*.062+ic*.031+macro*.037+strike*.044
    neutral+=.108*np.tanh(high*1.73)-.417*cavity+.139
    neutral+=.119*vein+.067*chip+.048*mica-.196*split-.185*joint
    grain=rng.standard_normal(x.shape,dtype=np.float32)
    neutral+=.041*grain
    aux=.514+.177*hue+.076*chip+.048*grain-.244*split+.161*vein+.14*np.tanh(high)
    h+=.09*grain
    g1,g2=grad(h,.47)
    img(OUT/'slate.webp',g1,g2,neutral,aux)
    # Quick orthographic inspection under a low warm key.
    p=(g1-.5)*2;q=(g2-.5)*2
    key=clamp(p*-.635+q*.705+.29*np.sqrt(clamp(1-p*p-q*q)))
    base=neutral*(.588+.63*key)
    img(ROOT/'temp'/'slate.webp',base*(.941+aux*.158),base*.978,base*(1.006-.131*aux))
    print('Packed',N,N,flush=True)
if __name__=='__main__':make()
