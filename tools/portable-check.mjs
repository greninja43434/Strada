// Check the local single-file edition without opening a graphics window.
// Decode the packed archive, verify every byte against the build, then run
// the embedded boot loader against mock DOM objects to check the Blob URLs.
import {readFile,readdir,stat} from 'node:fs/promises'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {gunzipSync} from 'node:zlib'
import {runInNewContext} from 'node:vm'
import assert from 'node:assert/strict'
import {asset} from '../src/asset.js'

const digest=x=>createHash('sha256').update(x).digest('hex')
const file=process.env.CANDIDATE?'temp/candidate/Strada.html':'play/Strada.html'
const html=await readFile(file,'utf8')
const metadata=await stat(file)
const alphabet=Array.from({length:94},(_,i)=>String.fromCharCode(33+i)).filter(c=>c!=='<'&&c!=="'"&&c!=='\\').join('')
assert.equal(alphabet.length,91)
const allowed=new Int16Array(128).fill(-1)
for(let i=0;i<alphabet.length;i++)allowed[alphabet.charCodeAt(i)]=i

const marker='<script type="application/octet-stream" id="strada-payload">'
const open=html.indexOf(marker)
assert(open>0,'payload element')
const start=open+marker.length,end=html.indexOf('</script>',start)
assert(end>start,'payload end')
const payloadText=html.slice(start,end)
let invalid=0
for(let i=0;i<payloadText.length;i++){
  const code=payloadText.charCodeAt(i)
  if(code>=128||allowed[code]<0)invalid++
}
assert.equal(invalid,0,'payload outside the text alphabet')
const load=html.lastIndexOf('<script>')
assert(load>end,'boot element')
const script=html.slice(load+8,html.indexOf('</script>',load))
assert.equal((script.match(/import\(entry\)/g)??[]).length,1)
assert(!/<(script|link|img)[^>]*?(?:src|href)="(?:\.\/|https?:|\/)/i.test(html),'external resource reference')

const kinds={'.png':'image/png','.webp':'image/webp','.mp3':'audio/mpeg','.js':'text/javascript'}
const distFiles=await readdir('dist',{recursive:true,withFileTypes:true})
const names=distFiles.filter(f=>f.isFile()).map(f=>path.relative('dist',path.join(f.parentPath,f.name)).replaceAll('\\','/'))
const style=names.find(n=>n.endsWith('.css'))
const js=names.find(n=>n.endsWith('.js'))
assert.equal(names.filter(n=>n.endsWith('.js')).length,1,'unexpected external chunks')
const expected=new Set(names.filter(n=>!n.endsWith('.html')&&!n.endsWith('.css')))
assert(html.includes('<style>'+await readFile('dist/'+style,'utf8')+'</style>'))
assert(!/@import|url\(\s*['"]?https?:/.test(await readFile('dist/'+style,'utf8')))

// Decode the text alphabet exactly as the boot loader does.
function decodeText(text){
  const out=new Uint8Array(((Math.floor(text.length/2)*14+(text.length&1)*7)>>3)+2)
  let acc=0,bits=0,value=-1,pos=0
  for(let i=0;i<text.length;i++){
    const digit=allowed[text.charCodeAt(i)]
    if(digit<0)continue
    if(value<0){value=digit;continue}
    value+=91*digit
    acc|=value<<bits
    bits+=(value&8191)>88?13:14
    do{out[pos++]=acc&255;acc>>>=8;bits-=8}while(bits>7)
    value=-1
  }
  if(value>=0)out[pos++]=(acc|(value<<bits))&255
  return out.subarray(0,pos)
}
function restore(bytes,code){
  if(!code)return bytes
  const mode=Math.floor(code/100),stride=code%100
  if(mode===2){let prev=0;for(let i=0;i<bytes.length;i++){prev=(bytes[i]+prev)&255;bytes[i]=prev}}
  else if(mode===3){let prev=0;for(let i=0;i<bytes.length;i++){prev^=bytes[i];bytes[i]=prev}}
  else assert.equal(mode,1)
  const blocks=Math.floor(bytes.length/stride),cut=blocks*stride
  if(cut){
    const copy=Uint8Array.from(bytes.subarray(0,cut))
    for(let b=0;b<stride;b++){let p=b*blocks;for(let i=b;i<cut;i+=stride)bytes[i]=copy[p++]}
  }
  return bytes
}

const archive=decodeText(payloadText)
assert.equal(String.fromCharCode(archive[0],archive[1],archive[2],archive[3]),'STP2','archive magic')
const header=new DataView(archive.buffer,archive.byteOffset,archive.byteLength)
const gzipLength=header.getUint32(4,true),rawLength=header.getUint32(8,true),metaLength=header.getUint32(12,true)
assert(metaLength>0&&metaLength<65536,'metadata length')
const manifest=JSON.parse(new TextDecoder().decode(archive.subarray(16,16+metaLength)))
const gzipStart=16+metaLength,mediaStart=gzipStart+gzipLength
assert.equal(mediaStart<archive.length,true,'archive sections')
const raw=gunzipSync(archive.subarray(gzipStart,mediaStart))
assert.equal(raw.length,rawLength,'uncompressed length')

const seen=new Set(),expectedHashes=new Map()
let unpacked=0,rawUsed=0,mediaUsed=0
for(const item of manifest){
  assert(Array.isArray(item)&&item.length===6)
  const [name,type,region,offset,length,tr]=item
  assert(!seen.has(name)&&!name.includes('..')&&!name.includes(':'),'archive name '+name)
  seen.add(name)
  assert(expected.has(name),'unexpected packed file '+name)
  assert.equal(type,kinds[path.extname(name)]||'application/octet-stream','mime '+name)
  if(region===0){
    assert(offset>=0&&length>0&&offset+length<=raw.length,'gzip range '+name)
    rawUsed+=length
  }else{
    assert.equal(region,1)
    assert(offset>=0&&length>0&&mediaStart+offset+length<=archive.length,'media range '+name)
    assert.equal(tr,0,'media transform '+name)
    mediaUsed+=length
  }
  unpacked+=length
}
assert.deepEqual(seen,expected,'packed file set')
assert.equal(rawUsed,raw.length,'gzip section fully used')
assert(mediaStart+mediaUsed,archive.length,'media section fully used')
for(const item of manifest)if(item[2]===0)restore(raw.subarray(item[3],item[3]+item[4]),item[5])

for(const [name,type,region,offset,length] of manifest){
  const bytes=region===0?raw.subarray(offset,offset+length):archive.subarray(mediaStart+offset,mediaStart+offset+length)
  const hash=digest(bytes)
  expectedHashes.set(name,hash)
  assert.equal(hash,digest(await readFile('dist/'+name)),'dist mismatch '+name)
  if(name!==js)assert.equal(hash,digest(await readFile('public/'+name)),'public mismatch '+name)
  else{
    const code=new TextDecoder().decode(bytes)
    assert(code.includes('__stradaFiles')&&code.includes('new Worker('))
    assert(!/from\s*["'](?:\.\/|\.\.\/|three)/.test(code),'unexpected external module import')
  }
}

// Run the embedded loader in a sandbox. Blob URLs and the DOM are mocked,
// while decoding, gunzip and reassembly use the real browser-compatible APIs.
let progress=0
const screen={hidden:false,className:undefined,style:{setProperty(key,x){
  assert.equal(key,'--loaded')
  assert(x>progress&&x<=.211,'progress '+x)
  progress=x
}}}
const label={textContent:''}
const payloadNode={textContent:payloadText,removed:false,replaceChildren(){this.textContent=''},remove(){this.removed=true}}
const poster={src:''}
const document={
  getElementById(id){assert(['load','loadMessage','strada-payload'].includes(id),'unexpected element '+id);return id==='load'?screen:id==='loadMessage'?label:payloadNode},
  querySelector(selector){assert.equal(selector,'#plates .plate');return poster}
}
const blobs=new Map()
let serial=0
const MockURL={
  createObjectURL(blob){const url='blob:portable/'+(++serial);blobs.set(url,blob);return url},
  revokeObjectURL(){}
}
const win={DecompressionStream}
let entry
await runInNewContext(script.replace('import(entry)','intercept(entry)'),{
  window:win,document,URL:MockURL,Uint8Array,Int16Array,DataView,DecompressionStream,Response,Blob,TextDecoder,console,
  intercept(x){entry=x}
})
assert.equal(label.textContent,'','boot message')
assert.equal(screen.className,undefined,'boot error')
assert.equal(screen.hidden,false,'boot screen')
assert.equal(payloadNode.removed,true,'payload element should be removed')
assert(progress>.2&&progress<=.21,'final progress '+progress)
const registry=win.__stradaFiles
assert.equal(entry,registry[js])
assert.equal(Object.keys(registry).length,manifest.length,'registry size')
assert.equal(poster.src,registry['plates/2.webp'],'poster blob')
let total=0
for(const [name,type] of manifest){
  const url=registry[name]
  assert(String(url).startsWith('blob:portable/'),'blob URL '+name)
  const blob=blobs.get(url)
  assert(blob,'missing blob '+name)
  assert.equal(blob.type,type,'blob type '+name)
  const bytes=new Uint8Array(await blob.arrayBuffer())
  total+=bytes.byteLength
  assert.equal(digest(bytes),expectedHashes.get(name),'unpacked mismatch '+name)
}
assert.equal(total,unpacked,'unpacked total')
globalThis.__stradaFiles=registry
assert.equal(asset('./models/0.car'),registry['models/0.car'])
assert.equal(asset('models/0.car'),registry['models/0.car'])
delete globalThis.__stradaFiles
assert.equal(asset('./models/0.car'),'./models/0.car')
console.log('Portable loader verified. Files',manifest.length,'unpacked bytes',unpacked,'installed bytes',metadata.size)
console.log('SHA256',digest(html))
