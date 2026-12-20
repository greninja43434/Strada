// Make a browser-only edition of the same production build. Pack all files
// into one binary archive: geometry and code get a lossless byte transform
// and gzip, while media stays in its original bytes. Encode the archive with a
// 91-character text alphabet to avoid the 33% overhead of base64. The boot
// loader rebuilds the Blob URLs before the game module runs.
import {mkdir,readFile,open,readdir,rename,stat} from 'node:fs/promises'
import {gzipSync} from 'node:zlib'
import {extname} from 'node:path'

const folder=process.env.CANDIDATE?'temp/candidate':'play'
await mkdir(folder,{recursive:true})
const html=await readFile('dist/index.html','utf8')
const modulePath=html.match(/<script[^<>]*src="\.\/(assets\/[^"]+?\.js)"/)?.[1]
const stylesPath=html.match(/<link[^<>]*href="\.\/(assets\/[^"]+?\.css)"/)?.[1]
if(!modulePath||!stylesPath)throw Error('Missing production files. Run the Vite build first.')
const css=await readFile('dist/'+stylesPath,'utf8')
const licence=await readFile('node_modules/three/LICENSE','utf8')+'\nQR Code Generator\n'+await readFile('QR-LICENSE.txt','utf8')
// The poster is restored from the archive by the boot loader, so it is not
// stored twice as a base64 data URL.
const initial=html.replace(/src="\.?\/plates\/2\.webp"/,'').replace(/<script[^<>]*src="\.\/assets\/[^"]+?\.js"><\/script>/,'')
  .replace(/<link[^<>]*href="\.\/assets\/[^"]+?\.css">/,()=>'<style>'+css+'</style>')
  .replace('</body>','').replace('</html>','').trimEnd()
const kinds={'.png':'image/png','.webp':'image/webp','.mp3':'audio/mpeg','.js':'text/javascript'}
const strides=[2,3,4,6,8,12,16,24,32,48,64]
const order=[]
for(const dir of ['plates','models','surface','sound']){
  for(const name of (await readdir('dist/'+dir)).sort()){
    if(!/\.(car|bin|webp|png|mp3)$/.test(name))continue
    order.push(dir+'/'+name)
  }
}

// A reversible byte-plane shuffle separates interleaved vertex channels.
// Stores of neighbouring vertices then become small byte deltas that gzip
// compresses well. The browser reverses these steps after gunzip.
function shuffle(data,stride){
  const n=data.length,out=Buffer.allocUnsafe(n),blocks=Math.floor(n/stride)
  let p=0
  for(let b=0;b<stride;b++)for(let i=b;i<blocks*stride;i+=stride)out[p++]=data[i]
  for(let i=blocks*stride;i<n;i++)out[p++]=data[i]
  return out
}
function delta(data,mode){
  const out=Buffer.allocUnsafe(data.length)
  let prev=0
  if(mode===2)for(let i=0;i<data.length;i++){const cur=data[i];out[i]=(cur-prev)&255;prev=cur}
  else for(let i=0;i<data.length;i++){const cur=data[i];out[i]=cur^prev;prev=cur}
  return out
}
function transform(data,code){
  if(!code)return data
  const mode=Math.floor(code/100),stride=code%100
  const shuffled=shuffle(data,stride)
  return mode===1?shuffled:delta(shuffled,mode)
}
function bestPacking(data){
  let best={size:gzipSync(data,{level:9}).length,code:0}
  for(const stride of strides){
    const shuffled=shuffle(data,stride)
    for(const [mode,packed] of [[1,shuffled],[2,delta(shuffled,2)],[3,delta(shuffled,3)]]){
      const size=gzipSync(packed,{level:9}).length
      if(size<best.size)best={size,code:mode*100+stride}
    }
  }
  return best
}

const manifest=[],compressible=[],media=[]
let rawOffset=0,mediaOffset=0,mediaBytes=0
for(const name of order){
  const data=await readFile('dist/'+name)
  const ext=extname(name),type=kinds[ext]||'application/octet-stream'
  if(ext==='.bin'||ext==='.car'){
    const best=bestPacking(data)
    if(best.size+96<data.length){
      manifest.push([name,type,0,rawOffset,data.length,best.code])
      compressible.push(transform(data,best.code))
      rawOffset+=data.length
      continue
    }
  }
  manifest.push([name,type,1,mediaOffset,data.length,0])
  media.push(data)
  mediaOffset+=data.length
  mediaBytes+=data.length
}
const bundle=await readFile('dist/'+modulePath)
manifest.push([modulePath,'text/javascript',0,rawOffset,bundle.length,0])
compressible.push(bundle)
rawOffset+=bundle.length
const raw=Buffer.concat(compressible)
const gzip=gzipSync(raw,{level:9})
const meta=Buffer.from(JSON.stringify(manifest))
const header=Buffer.alloc(16)
header.write('STP2',0,4,'latin1')
header.writeUInt32LE(gzip.length,4)
header.writeUInt32LE(raw.length,8)
header.writeUInt32LE(meta.length,12)
const archive=Buffer.concat([header,meta,gzip,...media])

const alphabet=Array.from({length:94},(_,i)=>String.fromCharCode(33+i)).filter(c=>c!=='<'&&c!=="'"&&c!=='\\').join('')
if(alphabet.length!==91)throw Error('Invalid text alphabet')
function encodeText(data){
  const pieces=[]
  let chars=[],acc=0,bits=0
  for(let i=0;i<data.length;i++){
    acc|=data[i]<<bits
    bits+=8
    if(bits>13){
      let value=acc&8191
      if(value>88){acc>>>=13;bits-=13}else{value=acc&16383;acc>>>=14;bits-=14}
      chars.push(alphabet.charCodeAt(value%91),alphabet.charCodeAt((value/91)|0))
    }
    if(chars.length>=32768){pieces.push(String.fromCharCode.apply(null,chars));chars=[]}
  }
  if(bits){
    chars.push(alphabet.charCodeAt(acc%91))
    if(bits>7||acc>90)chars.push(alphabet.charCodeAt((acc/91)|0))
  }
  if(chars.length)pieces.push(String.fromCharCode.apply(null,chars))
  return pieces.join('')
}

const payload=encodeText(archive)
const temporary=folder+'/Strada.partial'
const handle=await open(temporary,'w')
try{
  await handle.writeFile(initial+'\n<!-- Three.js\n'+licence+'\n-->\n<script type="application/octet-stream" id="strada-payload">')
  await handle.writeFile(payload)
  const source=boot.toString().replace('ALPHABET_PLACEHOLDER',()=>JSON.stringify(alphabet))
  await handle.writeFile('</script>\n<script>\n('+source+')()\n</script>\n</body>\n</html>\n')
  const size=(await handle.stat()).size
  console.log('Bundled',manifest.length,'files in',(size/1048576).toFixed(2),'MiB')
  console.log('  gzip bundle',(raw.length/1048576).toFixed(2),'MiB ->',(gzip.length/1048576).toFixed(2),'MiB; media',(mediaBytes/1048576).toFixed(2),'MiB; text payload',(payload.length/1048576).toFixed(2),'MiB')
}finally{await handle.close()}
await rename(temporary,folder+'/Strada.html')

async function boot(){
  const A=ALPHABET_PLACEHOLDER
  const files=window.__stradaFiles=Object.create(null)
  const screen=document.getElementById('load')
  const label=document.getElementById('loadMessage')
  const poster=document.querySelector('#plates .plate')
  try{
    if(!('DecompressionStream' in window))throw new Error('Open this game in a recent browser with gzip support.')
    screen.style.setProperty('--loaded',.03)
    const node=document.getElementById('strada-payload')
    let text=node.textContent
    node.remove()
    const lookup=new Int16Array(128).fill(-1)
    for(let i=0;i<A.length;i++)lookup[A.charCodeAt(i)]=i
    const length=text.length
    const out=new Uint8Array(((Math.floor(length/2)*14+(length&1)*7)>>3)+2)
    let acc=0,bits=0,value=-1,pos=0
    for(let i=0;i<length;i++){
      const code=text.charCodeAt(i)
      const digit=code<128?lookup[code]:-1
      if(digit<0)continue
      if(value<0){value=digit;continue}
      value+=digit*91
      acc|=value<<bits
      bits+=(value&8191)>88?13:14
      do{out[pos++]=acc&255;acc>>>=8;bits-=8}while(bits>7)
      value=-1
    }
    if(value>=0)out[pos++]=(acc|(value<<bits))&255
    text=''
    const data=out.subarray(0,pos)
    if(String.fromCharCode(data[0],data[1],data[2],data[3])!=='STP2')throw new Error('The embedded game archive is not valid.')
    const view=new DataView(data.buffer,data.byteOffset,data.byteLength)
    const gzipLength=view.getUint32(4,true),rawLength=view.getUint32(8,true),metaLength=view.getUint32(12,true)
    const manifest=JSON.parse(new TextDecoder().decode(data.subarray(16,16+metaLength)))
    const gzipStart=16+metaLength,mediaStart=gzipStart+gzipLength
    if(mediaStart>data.length)throw new Error('The embedded game archive is incomplete.')
    // Media keeps its original bytes. Build these Blob URLs first so the
    // opening photograph can appear while the geometry decompresses.
    for(const [name,type,region,offset,length] of manifest){
      if(region!==1)continue
      files[name]=URL.createObjectURL(new Blob([data.subarray(mediaStart+offset,mediaStart+offset+length)],{type}))
    }
    if(poster&&files['plates/2.webp'])poster.src=files['plates/2.webp']
    screen.style.setProperty('--loaded',.1)
    const stream=new Blob([data.subarray(gzipStart,mediaStart)]).stream().pipeThrough(new DecompressionStream('gzip'))
    const raw=new Uint8Array(await new Response(stream).arrayBuffer())
    if(raw.length!==rawLength)throw new Error('The embedded game archive is incomplete.')
    screen.style.setProperty('--loaded',.14)
    function restore(bytes,code){
      if(!code)return bytes
      const mode=Math.floor(code/100),stride=code%100
      if(mode===2){let prev=0;for(let i=0;i<bytes.length;i++){prev=(bytes[i]+prev)&255;bytes[i]=prev}}
      else if(mode===3){let prev=0;for(let i=0;i<bytes.length;i++){prev^=bytes[i];bytes[i]=prev}}
      const blocks=Math.floor(bytes.length/stride),cut=blocks*stride
      if(cut){
        const copy=bytes.slice(0,cut)
        for(let b=0;b<stride;b++){let p=b*blocks;for(let i=b;i<cut;i+=stride)bytes[i]=copy[p++]}
      }
      return bytes
    }
    let count=0,entry,done=0
    for(const item of manifest)if(item[2]===0)count++
    for(const [name,type,region,offset,length,tr] of manifest){
      if(region!==0)continue
      const bytes=restore(raw.subarray(offset,offset+length),tr)
      files[name]=URL.createObjectURL(new Blob([bytes],{type}))
      if(type==='text/javascript')entry=files[name]
      screen.style.setProperty('--loaded',.149+.06*(++done)/count)
    }
    if(!entry)throw new Error('The game code is missing from this file.')
    await import(entry)
  }catch(error){
    screen.hidden=false
    screen.className='error'
    label.textContent='The offline game could not start. '+error.message
    console.error(error)
  }
}
