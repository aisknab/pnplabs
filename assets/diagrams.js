// This puzzle is deliberately tiny. It illustrates verification, not a solver.
export function checkSwitches([a, b, c]) {
  return [a || b, b !== c];
}

// The drawings illustrate the chapter text. All labels and geometry are fixed,
// never supplied by a visitor or taken from an untrusted document.
export const diagram = (kind)=>{
  const path=(d,cls='wire')=>'<path class="'+cls+'" d="'+d+'"/>'
  const line=(x,y,a,b,cls='wire')=>path('M'+x+' '+y+'L'+a+' '+b,cls)
  const ring=(x,y,r,cls='pin')=>'<circle class="'+cls+'" cx="'+x+'" cy="'+y+'" r="'+r+'"/>'
  const box=(x,y,w,h,cls='chip',rx=7)=>'<rect class="'+cls+'" x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="'+rx+'"/>'
  const label=(x,y,str,cls='letter')=>'<text class="'+cls+'" x="'+x+'" y="'+y+'">'+str+'</text>'
  const group=(cls,art)=>'<g class="'+cls+'">'+art+'</g>'
  const series=(n,draw)=>Array.from({length:n},(_,i)=>draw(i)).join('')
  const yes=(x,y)=>ring(x,y,14,'pin lit')+path('M'+(x-6)+' '+y+'l4 4 8 -9','tick')
  const chip=(x,y,w,str,cls='chip')=>box(x-w/2,y-16,w,32,cls)+label(x,y+5,str)
  let preview='',steps=[]
  if(kind==='check'){
    const tree=series(3,i=>series(2**i,j=>{let y=j*152/(2**i)+95-76+76/2**i,x=64+i*86,dy=38/(2**i)
      return [-1,1].map(k=>path('M'+x+' '+y+'c45 0 38 '+dy*k+' 86 '+dy*k)).join('')
    }))
    const pins=series(4,i=>series(2**i,j=>ring(64+i*86,j*152/(2**i)+19+76/2**i,i===3?4:6)))
    const trace=path('M64 95c45 0 38 38 86 38s38 -19 86 -19s38 9.5 86 9.5','route')
    preview=tree+pins+trace+ring(64,95,6,'lit')+ring(150,133,6,'lit')+ring(236,114,6,'lit')+yes(322,123.5)
    const rules=chip(116,130,126,'A or B')+chip(284,130,126,'B ≠ C')
    const buttons=(v)=>series(3,i=>label(107+i*93,36,'ABC'[i])+chip(107+i*93,66,64,v?['ON','OFF','ON'][i]:'?',i!==1&&v?'on chip':'chip'))
    steps=[rules+buttons(false),rules+buttons(true)+yes(179,130)+yes(347,130),tree+pins+series(8,i=>label(356,33+i*19,i.toString(2).padStart(3,'0'),'micro'))]
  }
  if(kind==='translate'){
    const film=series(5,r=>group('film-row',series(6,c=>{
      const active=c===[1,2,3,2,1][r]
      return box(46+c*24,39+r*24,19,19,active?'lit':'chip',3)+(active?'':label(55+c*24,53,(r+c)%3?'0':'1','micro'))
    })))
    const rules=series(3,i=>box(235,40+40*i,108,27)+label(289,59+i*40,['A or B','B or C','not A'][i]))
    const pass=path('M197 96h26m-7 -7 7 7 -7 7','route')
    preview=film+pass+rules
    steps=[film+label(283,86,'Time ↓')+label(282,111,'one row per step','micro'),preview+box(67,59,74,49,'focus',4),rules+pass+chip(105,95,130,'Verifier')+yes(350,96)]
  }
  if(kind==='share'){
    const block=(x,y)=>path('M'+x+' '+(y-23)+'h28a23 23 0 0 1 0 46h-28Z','gate')+ring(x+56,y,5,'pin')+label(x+23,y+4,'&amp;')
    const duplicated=path('M72 72H155M72 119H155M105 72v68H155M126 119V51H155M216 61H313M216 129H313')
      +ring(105,72,3)+ring(126,119,3)+block(155,61)+block(155,129)
    const shared=path('M72 72h48v12h43M72 119h48v-12h43M224 95h38V61H313M262 95v34H313','route')+ring(262,95,4,'lit')+block(163,95)
    const ends=chip(60,72,33,'A')+chip(60,119,33,'B')+ring(318,61,7,'lit')+ring(318,129,7,'lit')
    preview=duplicated+path('M103 72H155M126 119V51H155M216 61H313','route')+ends
    steps=[duplicated+ends,group('faint spare',block(163,154))+shared+ends,shared+ends+label(200,164,'Two gates → one')]
  }
  if(kind==='limit'){
    const mesh=series(3,i=>series(3,j=>[0,1,2].map(k=>line(71+i*86,50+j*45,157+i*86,50+k*45)).join('')))
      +series(4,i=>series(3,j=>ring(71+i*86,50+j*45,6,'pin')))
    const zoom=box(132,26,51,91,'focus',12)+ring(157,50,6,'lit')+ring(157,95,6,'lit')
    const pair=box(43,26,315,136,'focus',12)+path('M71 50 157 95 243 50 329 140M71 140 157 50 243 140 329 95','route')
    preview=mesh+zoom
    steps=[preview,mesh+pair,series(6,i=>group('bar',box(58+i*50,146-4*2**i,30,4*2**i,i===5?'lit':'chip',2)))+series(6,i=>label(73+i*50,166,2**i,'micro'))+label(154,57,'Double the list','letter')]
  }
  if(kind==='replay'){
    const cables=series(6,i=>path('M41 '+(40+i*22)+'C120 '+(40+i*22)+' 94 95 181 95S291 '+(40+i*22)+' 360 '+(40+i*22)))
    const signals=series(6,i=>ring(41,40+i*22,4)+ring(360,40+i*22,4))
    preview=cables+path('M41 62C120 62 94 95 181 95S291 128 360 128','route')+signals+ring(200,95,28,'gate')+label(200,101,'?')
    steps=[chip(72,66,86,'B = A')+chip(72,124,86,'C = ¬B')+path('M115 66Q157 66 178 95H275M115 124Q157 124 178 95','route')+chip(300,95,85,'A ?'),preview,
      path('M91 95H310','route')+group('choices',series(3,i=>group('restore',chip(85+i*115,95,91,'ABC'[i]+' = '+(i===2?'0':'1'),'chip on'))))+label(201,151,'Restore B, then C','micro')]
  }
  if(kind==='signals'){
    const light=ring(321,95,23,'gate')+label(321,100,'0')
    const wires = path('M76 56C184 56 193 95 297 95', 'route pulse-one')
      + path('M76 134C184 134 193 95 297 95', 'route pulse-two')
    const firstFlip = group('one-flip', ring(321,95,23,'gate') + label(321,100,'1'))
    const switches=chip(66,56,54,'ON')+chip(66,134,54,'ON')
    const cluster=series(5,i=>path('M103 '+(43+i*26)+'C155 '+(43+i*26)+' 122 95 208 95H282')+ring(103,43+i*26,6,'pin'))
    preview=wires+switches+light+label(195,47,'Two flips')
    steps=[preview+firstFlip,cluster+box(78,21,50,148,'focus',20)+chip(311,95,54,'1 bit'),series(4,i=>ring(81+i*80,95,22,i%2?'gate':'chip')+label(81+i*80,101,i%2?'1':'0'))+path('M67 82 95 110M227 82 255 110','route')+label(202,153,'Keep only what is needed','micro')]
  }
  return '<svg viewBox="0 0 400 190" aria-hidden="true" focusable="false">'+[preview,...steps].map((art,index)=>group('frame f'+index,art)).join('')+'</svg>'
};
