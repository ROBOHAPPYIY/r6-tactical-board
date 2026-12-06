const fs=require('node:fs'),crypto=require('node:crypto');
function canonical(value){if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonical(value[key])).join(',')+'}';return JSON.stringify(value);}
const groups=[
 ['slashes remain identical across Android and Node',{iconPath:'/img/strats/avatars/N%C3%B8kk.png',url:'https://www.r6calls.com/a/b',html:'</script>'}],
 ['quotes and backslashes retain exact JSON escapes',{'"key\\/':'"value\\/\t\n\r\b\f'}],
 ['all JSON control characters have deterministic escapes',{value:Array.from({length:32},(_,n)=>String.fromCharCode(n)).join('')}],
 ['Chinese accents emoji and line separators retain UTF-8',{value:'中文 Nøkk Élite 😀 \u2028\u2029'}],
 ['paired and unpaired UTF-16 surrogates match well-formed JSON.stringify',{value:'\ud800 A \udfff B \ud83d\ude00 C \ud800\ud800'}],
 ['nested values and UTF-16 object-key order are stable',{'😀':1,'\uffff':true,'中':null,z:[{b:'',a:'/'},false,1],a:{'x/y':'a/b'}}]
];
const cases=groups.map(([name,value])=>({name,value,canonical:canonical(value),sha256:crypto.createHash('sha256').update(canonical(value)).digest('hex')}));
fs.writeFileSync(process.argv[2],JSON.stringify(cases,null,2)+'\n');
