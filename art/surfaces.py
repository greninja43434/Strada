"""Tileable packed shader data from seeded fields, aggregate size distributions and water caps.
There is no source imagery. RG channels store derivatives, BA store height/coverage and roughness.
"""
from pathlib import Path
import numpy as np
from scipy import ndimage as ndi
from PIL import Image,ImageDraw
from math import *
ROOT=Path(__file__).resolve().parents[1]/'public'/'surface'
rng=np.random.default_rng(8157)
def field(n):
    global N,X,Y
    N=n
    Y,X=np.mgrid[:n,:n].astype(np.float32)/n
def noise(n,m=None,x=None,y=None):
    if m is None:m=n
    src=rng.standard_normal((m,n),dtype=np.float32)
    return ndi.map_coordinates(src,[(Y if y is None else y)*m,(X if x is None else x)*n],order=3,mode='grid-wrap')
def normal(x):return (x-x.mean())/x.std()
def fbm(n,c=7,p=.62,stretch=1,x=None,y=None):
    return normal(sum(p**i*noise(n*2**i,round(stretch*n*2**i),x,y) for i in range(c)))
def clamp(x):return np.clip(x,0,1)
def grad(x,s):
    p,q=[(np.roll(x,1,axis=i)-np.roll(x,-1,axis=i))*s for i in [1,0]]
    return .5+.5*p/np.sqrt(1+p*p+q*q),.5-.5*q/np.sqrt(1+p*p+q*q)
def save(name,*channels):
    data=np.uint8(np.round(clamp(np.stack(channels,-1))*255))
    Image.fromarray(data).save(ROOT/(name+'.webp'),format='WEBP',lossless=True,exact=True,quality=100,method=6)
    print(name,data.shape,flush=True)
def drops():
    field(1024)
    h=np.zeros_like(X)
    for count,r0,r1 in [(15500,.56,1.52),(4420,1.41,2.52),(1070,2.6,4.35),(130,4.1,6.1)]:
        for i in range(count):
            x,y=rng.uniform(0,N,2)
            r=rng.uniform(r0,r1);w=ceil(r*1.72)
            v,u=np.mgrid[-w:w+1,-w:w+1]
            rr=((u+floor(x)-x)/r)**2+((v+floor(y)-y)/(r*rng.uniform(.91,1.36)))**2
            cover=clamp(1-rr)**.68
            j,k=(int(y)+v)%N,(int(x)+u)%N
            h[j,k]=np.maximum(h[j,k],cover*r)
    h=ndi.gaussian_filter(h,.42,mode='wrap')
    save('beads',*grad(h,.47),clamp(h*1.6),.5+.15*rng.standard_normal(h.shape))
def rock():
    field(1024)
    x=X+.041*fbm(4,7,.51);y=Y+.032*fbm(4,7,.54)
    a=fbm(6,7,.59,1,x,y)
    # Fracture planes and mineral veins.
    b=fbm(8,7,.65,.5,x+y*.0,y+.34*np.sin(x*tau)*.14)
    c=fbm(12,6,.68,2,x,y)
    chip=fbm(68,4,.79)
    ridge=np.abs(a*.65+b*.35)
    crease=(clamp(1-ridge*3.4)**1.5)*.8+clamp(1-np.abs(b*.84+c*.16)*10)*.39
    h=normal(.58*a+.55*b+.13*c+.042*chip-crease*.69)
    speck=.058*rng.standard_normal(X.shape)
    lum=.54+.096*h+.061*c+.072*chip+.024*fbm(4,7,.85)+speck-.117*crease+.1*clamp(1-np.abs(c)*14)
    save('schist',*grad(h,1.18),lum,.48+.178*normal(b+c*.44-a*.45+chip*.5))
def road():
    field(1024)
    pebbles=fbm(175,3,.94)
    dust=rng.standard_normal(X.shape,dtype=np.float32)
    fine=fbm(28,5,.88)
    coarse=fbm(6,7,.72)
    h=normal(pebbles*.74+dust*.42+fine*.45+coarse*.14)
    h=np.minimum(h,1.11)
    lum=.475+.12*h+.064*fine+.083*dust+.039*coarse+.048*clamp(dust-1.6)
    save('chip',*grad(h,.285),lum,.503+.186*normal(fine*.3+coarse*.71+pebbles*.25))
    p=fbm(5,8,.685)
    q=fbm(6,7,.595,1.5)
    r=fbm(9,7,.705)
    s=fbm(12,7,.702,2)
    save('fields',.5+.163*p,.5+.164*q,.5+.16*r,.5+.148*s)
    # Longitudinal fatigue lines with occasional alligator cracking.
    cracks=Image.new('L',(N,N));draw=ImageDraw.Draw(cracks)
    def crack(x,y,length,a,d):
        for i in range(int(length)):
            roll=rng.uniform(-1.07,1.07)
            a+=roll*.33
            x1,y1=x+cos(a+roll)*5,y+sin(a+roll)*5
            draw.line((x,y,x1,y1),int(rng.uniform(113,225)*min(1,(length-i)*.21)),d)
            if rng.random()<.067 and d>1:
                crack(x,y,rng.uniform(6,31),a+rng.choice([-1,1]),d-1)
            x,y=x1,y1
            if x<4 or x>N-4 or y<4 or y>N-4:return
    for _ in range(31):crack(*rng.uniform(15,N-15,2),rng.uniform(20,88),rng.uniform(0,tau),rng.choice([1,1,2,2,3]).item())
    k=ndi.gaussian_filter(np.asarray(cracks,dtype=np.float32)/255,.64)
    x=X+.045*fbm(5,8,.596);y=Y+.062*fbm(4,8,.605)
    v=fbm(5,8,.55,1,x,y)
    wet=.465+.132*v+.061*q+.042*p+.019*dust
    save('weather',.48+.134*r+.04*p+.049*dust,wet,.50+.13*s+.054*fine,k)
def bark():
    field(1024)
    x=X+.014*fbm(7,7,.55,.57);y=Y+.054*fbm(7,6,.56,.58)
    flutes=fbm(35,5,.58,.135,x,y)
    b=fbm(64,4,.72,.21,x,y)
    a=fbm(4,8,.701,.58)
    h=normal(flutes+.43*b-.44*np.exp(-abs(b)*10))
    save('bark',*grad(h,.71),.476+.119*h+.066*b+.071*rng.standard_normal(X.shape),.575+.197*a)
if __name__=='__main__':
    drops();road();rock();bark()
