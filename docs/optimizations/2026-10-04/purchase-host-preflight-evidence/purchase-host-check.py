"""Fixed read-only purchase host check. No migration or service activation."""
import base64
import hashlib
import json
from pathlib import Path
import sys
import types
import zlib
SOURCE_COMMIT='c25ff266f9b0ce2b828f9c2fd4d6643a86b14010'
PINS={'preflight': '3cc96989ebb859599c26f59ef52acf0da26c1429c8568a70eb987571a433cda6', 'runtime': 'a516c727de1f02a0bc7fe08875e11665dfc33ed9154de9ac457af8bfdcc5c551', 'common-loader': 'd201a1e3efd18b41256ebb38f42b726a8cace283f58727a47798df3be4fe64ae', 'derive': '0c2e6e66a4fe52465b7b4ad747250724c94f2fb3982670b818a36c14d72efe24', 'image': 'c97c5d19e1cb88e7978c8f237cd0b4d1e4d620a69eafc84fd35c86437b4b1770', 'algorithm/runtime-binding': '44edb95333fa7525dc9aa3b7bc1922a3c88ac11693de8c4050ecf56b5741fc9f', 'algorithm/unit-switch': '8274cf8be68c03525999f3c5a25a321ad6b0e29f45c38c9621aa797895f416ea', 'algorithm/host': 'b6d35bf16b67de035a85f57846c0d0fcc6995c26ded2682f70a30dfa5e0674be', 'algorithm/health': 'ab1741ccd5e137e36c482d6f285fff3d4f260ac558ff01bc374eca0e40ff3ae1', 'algorithm/proof-window': '72f2eb973c516f0cdba80dec67ee005e74167d7916bfa3aab313e7870b1f2144'}
BUNDLE_SHA='e16712137e104ddb855264a35511d9612ce321c3d111e12cc9ae2d486170a9a0'
PACKED=(
'c-rl~X?NpBvLO0bFz#~(q)k%X7rEK*s3ew4(<-U1q_Vq@q~XDmkkCaDyaZV)-Maek6H8_y6AP&-+tc&mx!V>2<Qf?nTSi2F{lQz@C+m3g@Obbb'
'yv63>hr=Ik>3?sM?J{)M!VBZ2NK?myr*xC7Rw8Vs8*d|=;6VhR(w1|cIE&;yUN)SS_xvc98z)&iN2gBUEf#6(c6qc|IO%q^TEqex+%7lqqd1@@'
'4!rO&PSZG9I*&=XT?p>x(ObrmNH?kTxJ@^XFPsN2eQ16b>o|foph+I$?J|B`CF_mzu-U9y0kpr|=y(50lcj!0li-uczNP5`+E~83xVm<xjtgUf'
';orBS;J-G(msXHGx-jYwr}*vQG4bPtXa+E_IHWPJR!wgeAK<?Xvjc?EGuHWKc7DCTmUj;WZ7N9Mo6ns>Q^&^_A79m25Wq@ppvvX!=<NL!)Tp^}'
'm}JG9y}loW!*RDa3?}_S7<k?==!`plCmgf~<Kf6{I8+0ccP-SzYT<37Wc}#YZ<imAuHRw9UjZl$hh_<Xc!UicptpoM9k?&fe>-1qmk#_>HtH?U'
'Z}FHOxXw=w{e-{nLF-8@7R^t~<Y{@3ti&=7n?bUS;`{B|+W>aB4va*WkCzTl^yPMWdV=uTJ3WBr$Ln_&m#5eN#PSm_=uLW)aW5GAq1PLFJu&LG'
'+udH+8HHni&}~nmusexH9k1JK55tidw);J3xF@1P#~(s_?~hK;u_**pexA+GomMK=pW{H#q8wlRI=lSmj?&Gw2ogZ<XQLYaFBB2X`9HVuTGT#!'
'i>;_1GHm0>p=T#fon^9duGd>3KjA-XFHVK?E0&n8*U7r(Ud^tqPA|^qm#|)^?`QLO0Kn^a^UK-Wk5{u3Tw(lQu<&4?pCzzw-(6pSxT+c3szq;('
'ljTwbxFTvOIL3hA)>5&E>ee`(VAj0#S^=!yM$7}<LapX@x}#Pb{?`GV>-T&0hJ#JCa91STO+9OAvwk+(#eb+EHjO>tZ)|xZzHC}gYi~8@PHQj%'
'Y;z63oj)Y$X6ZeODeiisZSf@#tBv!<OT~<S!q{@1K{Eh`Bo(!K{sTZdTdaHNa^-Cv6cE(n;XA}z+D5X83=l8_1Liooh9f~R?F<@@oY)kImVzR5'
'=4}@nHRoDgHfqBu>!O7t0fJg{f0<poNT)Xs4F@PrDAwuptNRXM;~qNPx0|gpymM*dNED6&gidp|3=&`o_xLRi0X5>yv-@HIW-ZcHvIGpAnj-+%'
's1GI-{Um&bg6dNX$zN?a81zO~iwwtwSk|yY-TCX(!9qi;&}O?{W-TFu*`^KZflEd45;#%?g!KAmJK>TE^gANV2ENbd@iN}b=Y;UMK97$HFh4(D'
'B3v4Z#X;XVn>lg1hND?s!;z~o1(=xoh4A=TZUWsJJ*g%MrWM`g8Z!H)7sdc&0U8BCf7dV(AZqH!ROPfyM5j(AyydPpdf+`#Tu!dxOs5V|Ut;{Y'
'z)*kJ`r-&$i^L04DrpXm<b&rqaZowPr-wKIOh=v~LW?%ZF;D^An>E)Lkz{{fv=M8!PD9!}uS8AOM|$fg$-*2J17FWruEh<tdzY0{A`NV9@rbMy'
'K+Pf#!k=s1xT=(U*T`O~3f4<nE!XHE*sj+odQJ1IZ|*kku?5V7cu!4MYB;ASz|R$rELkd9@Wzz`xRztOdhoh~p?imms0M%IF2z&6fK4~?9|W#$'
'mQjJ*aajbi3%~*p(YeDlI8T<M44;gB(~`&_q6jzmXEEQxo=thZ>s6IC^4Dms<+4{4K1M+iCLPvp+=FepK7g(d(&rS`E7&YZj7pmxbq)_GG2EGi'
'y$%#=9j~A#n6vN7f^~BjlQ4jLUZKE^3tg^|9^V1X<aZOe*#I}jnu#>ouBjw8u-tec(XZV*>KRL_mg;&FW^bT~xeG}SOBR5=O#49|U*q=K+gU4y'
'Nu;%Uj<vEJBa!yF6))2jiV{Xmv!^`!HHD)a_cUY#GDe2;kzcQP$K1F;)|VQUP;@HdrozvB)r*Vwe~%Xn5pw0X-U8U1QSkH;#9$tTg5V883#!Ka'
'X>VW0B==%xXPz$>07hh;Akil+5Fc9w@i7#uMM7GaON(`S@`rbUGvLPYm$3${vZ&P~-T(?h$$sI2+)MJwtt-gWsLYQk=#-D%F(5g}{XTVDxk&lC'
'Fjmh8Dej8e_!T4@lwj&MY2ps5=#kmnS}X*%_Tc5)0Ilnaa2&?@7z44cq7V!b)Rw4)uZqlp<OEOv0s)H$bWJRSSm4{6uP#cc_#HO+<{tJEmMYeQ'
't+9Y-q=PSaFZu0ht4X;H2lQ<V8w1EJO84pE0jXl73IFtJrLBA$W^?{ymA|?~PZ~Kd2LG<VO8Usu)9;f(=&kSm^<ne4a1pMk4lI%<v947z64kfV'
'k?S{YA_}#ByMx*rGZsf6`53f&JDSP3IM!E8o@_C%V^}0K@dheLN+1o-rAeotyuC`E(94TV>SoR8haj?qp%&4dG_O1vI0<^LDg2a55XSuF1}zmu'
'>UZUOLpD@`WT$i%uuNLC`aM#TCC*3)?-OYDNJv$Dl?cnrj<QR!c}muwRLO7Y=5w;xK1zP}6>0xrwG9LJ^yvw1X!?nztCoB3KT618xg3pMq0eS1'
'RyXmn{_;v8j+k_gM4~K6jiXf7aFmTEFPwa%xR*X8Pw*ETho@$9wTAt;-aJo_NVa1sg1*p(0D1mZ5GoTHaqPYe`m7Q!eK!K009aPfP4yGV!wg4L'
'q|#WCpR%{Ur@f5Tpco1Vu$nOCW)r9dVr#@rB4%eTGAX;cE7(V#GTAOfo6Nd)^CR{_V2I+yhKI92L1emL#+fpjaqVRN=xwm}*RQS9lb09wu0lRU'
'f^7-g?jJ>P^T=h<+aDUHbsZSGwymSR#bHrCCKC{`7&N$}g*-_%4qMpQWTE-lStic$*(sXUV<2{M5M%9Silh+9`t^fw07HPSqhbty$ZXC;-Vtb7'
'%<S*10v<@>3HpAp*?J2HhliuM1<@G#UMz_9wwxni+c1OwqDMApG?V4x*-_FK4LuGQ>No%}NT93)-;?$8?a~Xq6^slP94(cw9|(S*g(GcPY0J5O'
'07wEZz`I1SMN<v}XB@^U2!o)cBfb_*|3R{P)(=Ulf3BXw%-j#aL^%E1%*7v$F0a`z|Jh@Fk9}olFCnIgo@b};Ptp3{8TQ6~SmN3H4`)Z$GqS=<'
'3%fK}08tjA-<$Y;&=o;v<azC=HxZr5Xc&oh-y8HMlXhp+^~5-s3?|XIABd5d^xMP1C=`=%f7Ej&C6bm8XfX=l<8b0nI?!O`hvW9JGx5Cspx^6s'
'qW-8IOeWn)uiXtqFdB9S<De~uJwNQWhk@vi``F^kpJm2IX*F-W#$M!6h*mO{atXMABE#wlr0be1g0#6!QIfQ+v{bsadYYpQPV`Ne%(N%`zKuiY'
'Z%*5OdCxC%)YL2y#%pR7NWr5xD2{?C2bIodq&S`pI9XPXINi)c@wwsXr+AqdPq5*I@d$%Ao?z4l{BRG>cX#<??z7R>auF{-8P93_UuMUTNN?uL'
')OZ!hSC-Y4*yJS<KG`?#czlKSJRlPrpm#vfP{U4vLV)6s;(x>%#PZ-1kV~X_u<Jp^K$Rn)^>yM+>fra5q97IaTq3<`nX!;;B^xb6el3^`%VZKD'
'W3tlCC-HpOl4me2wWH@(?~Xul#RgZvr-^5a=LS8%|MkXK29$a|XXxd|k<Zc(Q_d%Adf`|`4lGG=QwTr^=5=kOVS*+!sdtp2^aD~a(727uO|rsW'
'1ODB0SQ9Ngk}9Cbi}~fr#rfGko&V;ilT#4Bt}ib2i}Q=O7iVV|zp3Zrvy0h3X2*7eD^KbsPy}@z(D7gqsGFP!AV=E*Arb`c8duDV3CM7%tq4I_'
'QOHmjTUYbbD;RkVYpOlQ#xwN>X#~QQULtWbi#q?)X(#P&H`fI&J&0D~3-C%LL9qH_2?F>U#Svm5d1;Nb7uXV^0Sc@tVbK8Qxt>Siv~)%#;Gwok'
'iYY>>K~z<+6iOB;s%wZ?uPZ<z*#toa;fb0YL&9k~ox^hZ*(T`OVlau21Uw_nOa`q2@Vr|zXJ-hW<NJ$~S$>YV^vS5*E}0HW%HKHfvSw)asdbYm'
'%XrgZlxXCcN4=yKy^*L&4joObVy&30JFwGAHgbO7o?o25IlDOidu|`^M#&sHMtKxtdTSzLp-2G(FK55hxSoxI*}D?-sJ5YI)k=`2h!^>u2{DH4'
'_G>yIhDyc?`p`j(RQ46wE50E?u~hH!pMe9e*WPp9^1@uyG;~oTC0OY%_=p|gO}r!mw0ew}wSIdtY;Y}5$U3kYRcrO~9gG{E8mmBkADaJELQg<*'
'6JIun3{<;fvGr7@1qdPJY`KODP+9wfiBuJ~s<Jv%#oiwljsr1H7K`L*o<2X)uAQ>hnD4_n3Xu|nk}xu{Art{1QVrLZPe2=`7+_oG<Vhnk82MA#'
'=(wM~7CO0#^89dz2*af7mG-%Bu+d4!0#F!{SeXX9%uYvrS6k^6i-pwy*)m5f#TPtx5@af&MLMizZbgJ)c1VL(4OK%@pHLa-!()+XqXzgov{9pa'
'J(B-X2&*MrB_wKcSSYAmGhqD;^HjkfLoX4n!y3i-RD?Cj7Rsa_m=1exM4_ccpoL|>%Z7A1G+j2dfoHBiYEKK#Hijq@NQ3MjRSJV@x=LkW`zu;p'
'`~|?$?4n*_tW|~80P6N@8cl^Jq8$`a7kQP<{ri*><;J3cXq^byJ}!n+OUZ)BLb>*HOF{3l^`J*GN=<h!T8YmL={<%LTKft!KU8O@@^B!7h_qlV'
'^@tTnUh*J8V=x-Upn2QgPhaoR-ZxbMxN$We0_{K2Mn?sw5-eqME*3<6@-9E~`>nSQ^CQydx4Kt;gY3rieX8wnaWddWfAT$B9y;D;;{^|L6DoL='
'ZyXa~@`Qx2T)k|O#S*??QTxkg?Je1^I!BwKSnu!|(Uty{0EzMzEg&9Zy_wV5Z>@mV;xiJ`K(lELIQ0QR2fxMBOune8?U3)Ok!t}cuXyqn=;dQ!'
'voQoYn|$B=8hR$Iz1Fk;jow!dptV{jc*G1$EG(|0X$+_a>{O1a8r9X$f{i@;VBm+`t3vshEj%U);#Ek3LZ(I(tjmrVMyVFPB_DHCI@S5o;u#6D'
'bi>7;z?$Op!L4=_GKoqJZO|Z?i532+VHb5d>Q^7duD1Rn4(7<KQ)BY>w5fqIFDI)u)ib+LM4?~_vLsGp?W>P?f#hYRPx-zT&U+;V+;!Yr^mwae'
'K$7xSc%FUxaj%4<B}7_CsHttya+a+C(rfcH$OiakZnskIf|zT~uBOlOzt_PrYhAjvSk>){-{>4r-MCq+tkt|fo-vD8;(ED9Un!W74$onk=l(Xl'
'7aL{Yr33D&-V`C1-PL62lJ-%4C_qMAD0b~Bg{WM(+WS#`f3@=?4aufPQW4ncVxotb>CdkwTzVVHW78^Yvn8HzPs-2swOw&-6mcv1D)Cv_0sa5q'
'TjSs6tx>wlIbqeJn<XS7Svfi8UMAfY#DabP+`6VE2@(}S#)=<^!PYAj5}``q&|4$~7_lbH&H9;yBK9<(=Q7;ng88wR>>)+{4BpC<t8itZhHqRL'
'={;)STC=!-N(KK3XiS#JU2(KQH{=aEzwR)OutR;eyJ_IM7407D;wYQ(azl=*)y)B<G&zUrupX<mppPJkg0NGv9Mw%2v`Pc<8!IyNl=cw2YK39H'
'2pDMsD1!`bA($Z=VnW<RWZY12QqQ)RPxY|XD$m#K@?0GEU!034^h8AGp)K&O0I+?zT{(~5vqN1uPcdkSATx_ED`*@8LXoSIOUhc1yC$&a%Dv6!'
'%KkQ9gj$JIYR4aIegVGjfn=!pI;n?KvIEur6mt)EV`w^BA5-s8BLnaS4;S)9P4`iR1&&wu-NJqrz%rzaQ`fVzPUEpoOX}2Go6doKjte+fWB<b!'
'!3H{?tpA3m?NR&%u;uDM&JM^9quhXgcG69}SSVyo9Tn8;n0`kG+Pld(s^^IcJe5+6(SZJ+f@2jtap67sq35Lkxj59Ly3zjUu<RP#P^7-E6%=JE'
'+OZ@}ESE<FiaI22S$e{+wB9OKW+=t=UB(ecG=sw#6%E6}PL<bOLUWSl&M~HblE>I={p?|xwx{owVF-o|r_30WnOOiwk|)h13uX+<-475jiJDxc'
'5K>Q!tVu<X$_AetE(nxm87#JB6U{tbw5J^!yI49UufOvI(Hzy4HHX?a&`A(z3y^7)yu1bZf28O{XQ8!ozxI~sct>uCa%bKy$!YK*S%lOp;R^2u'
'Y%D<Yq&b>{wFpGK0-CkLNDHXCK{r07KHV<S;elNR$wTn*aZ93mgN-u)1Pse{5@>U+K;l@u9mE}AgV68dd5_!Qqqlh|kNZc5z-XO3QncbC_8s~D'
'gIQxO^iRYvgzeGs@$AF((fRQVJphI9+QVMd8T2RJPBa`wy<WFH?07-cZU_DTc+~Ip!|`}Dnhg4p*BSfXr0<O<{fXZT!%?T>-Y&0>FFsIPy<jBz'
'VP`TJd){z77>zo@oA}U3f86o<y`a}_3xD8^Chch4^#kZj2+?hiK%o<2&>g#(FCaGeyZ!WTmnTQ)<~Sbq@l^V^)AN&y-_Y-HjE`4;pW#Cn<Jhle'
'm%n14UzLF39#W|WD^2(`;3pEU@VP6$!rH>)gr1~n?a+al0vQJm0d4Z?Ud_&C$Jexib7o$N|1S&&gB_=7!#O%xi!YnC2Oq>L0ilXknCK(=2+xU3'
'Y=BIHbcZCt^(b=L1GGE^p$Z!UlG<=nKqB$ZgTXZD=Nz+4G^B~Y!SS$IeYIUv%w0qNXt<#WVzSLQ)UO6b<}C!slt-J=@#*h#Z$m`#?d8RL$BXBb'
'4Pu^pk=Q7sMe6+aZgx3y<WQ$B!v{1q12KOBsJTDmp7@iJ1<Zauo&7eagaM2eWj>e7?V~T&rOtw+YVijWY-2iFTqH1mndW2j(27$;h>b3&{c@bY'
'P0^iF^+R-0b2*<~ws0HQTqL#uy5b*v66>W{8~}L>lg9%r1kiKqtZZ?lymACrA>nHh6A@)v)W!T>Z1AZ@ua41$W&Y;k;u^sqD?OoSvaCZz<@<&A'
'?QLnBCDv`q@%$BL-s;$V=Bta-0sK9r$-_q4uCQ5nrb_Sv#|4l0$8fz>$K!K`U~Zx0iFQiT7amv0L-a5X<SOAArd%67z~o_M15iD`)OR;}qpIQw'
'$7U`4<wPsmE*6jI;aziYyk^vHPVT;rUusSL(0{3a?Y(5ro$ia<aB^+dO>H?h5)(&n)UfZQCz|z*CURFd@LMdr6`nz}(gxfMwOYf$*o3WRI?H|I'
'diJ=KeNW8+0ZiqLX-PRx#=<$efSLs$jcP`{vOCdL|EAm#JwL6<R(QTf8~TN+M(#n#25fXxpYuu{2{jGJf|h-hp_5|3J9ZSY$TMM?LFLp@jx37p'
'sUrX`tGHniQsqlm0UelSXHbp7a$fefpqIQYGJ<L|syy>?Os?Z7USseW$6zjw#Z>b9i+aDY+rKM=9+%7dr9vc-6us3|VR_8WQ9g1Eu3172n9IOR'
'Us&JuEVzJ&4kd2+zLYi0x!RjkHE96$PU#uIJ<-Fzqy!*wS<Chi+PLu8#$O$fgDUo?-V`Jb{k5XIzv{gy%l~BVo4+_m%isY;@eRq*zPOLcDC2+<'
'fG_@YE7s3=Izf)=PY-BOMJ!(iWC%>RK8X}0{BwhU7h(m(AEfBVc)3N1S)M*%b6Pc^vAU=_tO0qQZom1EY}ahhd2T5+(hJetfVx<`tmR3}PY(0{'
'MuF78Clnu>1i~hYbP`H=<|Tu*q)9pzq<=SA+G!Gn#JCsS2(Z_oSlN-Pjjb+EtWcEpWW$J#DLoHqWU(&xcP0|~z7&8yDxRxe7>qUmJ!-qoymHj>'
'H7o2>nxvLr^f3{AR1yTMgj20#)j&F~<5GjrmZEo>RMwnrimB3c$k^rV=)@s!TsornIHir;AUL5yPlhAIUcxOC7GZc-P1RGA)4D*OywbX7+Motf'
'X)8Qn3=w;p693Ne3jWS9?WBfO6Y8vKn^vp$1#+E*5fbV(6k=s4q;aKDK!iL^R=wPCW9&ec!7yKp&f5t5Mn&o!WTfnsasoBq@rdr^5~(%P2VhcM'
'X4l&%?Lk9fn(#s*fn<;+t;&`(@%j&>PMRK}d2Wm8h!|lPG3YKR;yTw)xVhnT=xl(1t#L`PbHq*66z_IIM<jpgC-KyfAv+$LCZNVjtm6b&iI+05'
'WMXxofZwVDdTw=)Wb3msO|n1^l2~-Zc$Ks0WVUOW28xXnzmbW?GIX9Qqeix!D1{!L+@|n?4JJBx)zO|mxNFx&KoYe%`x2)cgothoC0c^ZT10D+'
'J^<~9QV5F7eyUBN=p>m$QOg|QUI$1$qH0oAaOsnE46i-;CRbiINoQ8nF4ZXUl;N-W+8%kPaTl!*m#4p?#p3|23q{_+Zmi~EBKvQBPw11K&7#UH'
'EPpsH;p$n*@$_V5J>wuSBfmyMD;X%QqqbU{rwz@j({|Etw@u?}o{}0cSLD=yebJSzFs6!QSxMmK1hrS%-YLdWwva7>xSay90a3HJajIO5YsJv}'
'%q2rYn5|6vR?0kAEpeAH0AJ+S<!HMXaDRbK87#IG)l3QcFoPh_GLFc1p4KsiazA>&q_P1d=(UIzaXeIQn62@iSE16t_cjSjhahD^8&YourpAU^'
'%pE8V$i_jO6}@9169wb^c4>z09E139tsZ9oI6m7Gi`Q@%84broJS0SK_>j6oe?s@k#|&yDcM9(@pT3b^wg@yjy@Iz)mN87m;MG4lzI%JS%%2cr'
'SHT19i<)c*J>QlIo|EN=X7m=p8a>oXno6ISLB6GeLo*k{C|(g@XuBG=Bu({lccMJ*T89MkNTVrFpY%DwrH-;^$3E?8M<>S0|H<Lx6QMf1GV}2s'
'pPd3O{Ho5@6rl#L6Myz}#sNx$p%d?}MV2MNe<s|bLsZTwP?B^Pbjd~RztX^dyL>ZydvQ6-taj=8^Ff7wip<!9OtaZ-cZcmsr`P=4MF1YXy`Eiu'
'b0ayX!EJWiGS>d`;^I1MQfva5*CUjFvCNyJtJ&G<`OJvF-<SOL(2_F|*r@;bf!_^=y>Kud2BTik^TK|6*d7c-Clr1VMo}m72K~XH-J6U$zUcS*'
'o`^z!Fzj?i)M-y#gI2h(NSrTf)D=Cy>rX~rdl2@*t_UZCXw)AC9{fA*N8PX&K%1i5!^{Nz!7z+GuQM6<qVCumi@<$p?4DIINp1P`hJM$Z3?|{A'
'(}f<QaMBwDQ7;GwzCW0>!#0em7f!nVz#sHFVY}0x4Ekd)2s-0#chc{T%cti}CgZ_aj6^i>x=}|AMk448I^nPzP1-}R?@zp8FzAl`;h@v$z+@-k'
'u-zVa+WxpVm~{Fyy%&i+^Y=&Rr*CJR`*{qg6?HqqE>xL}y)LXs01ylPZa*0LBVV+|WYX_M<H=yy>vUjtViH7tH1x)UQExQ<({uH{0oD8T{FgG@'
'd-~u}2$*elm;17nl7}o6Xg!E8VSJAnsf_B%xkaY6k(OT-z+_Ay3yxxbS|U+NS7HEY(Vwp@%>qXZxnJ3aXT5uIEtg$Y?<UnbT+rhz<p?35*UOLs'
'Tin|Jclf{m`{wpG{d!kNYBa6g{O_OdeyabhjKy_Q$BgVftLM!_vg{d0y07fYTi<`ay@kH+syb01%QtN`6W=dETbK)6_>@|L(L-apEgtVOp%E4m'
')4pN4zdy_=Bm114D6N$3sicyGJ{lr^p^5MHVb6@eO0RvdUBI=wJ`bby;plR9em(zidaljDQbo1v*t@#iXOb(c^ndxDu8!Z$-XB>q-8JcMnqNvk'
'72uPLg){Ctcur0;H4p7s*E>*7?JYCQwA?~=zx<~rT|qDk@X#@}0Le2C=u@c=FOUG$_Kn%Hf(B>#d<}#un^G2bZpv5%ZHT|iC7t4MMvOv^mwM_I'
'89;MMwrJYS<mId>@g$}C-J_}GoTiG(p9~*0-D*`fFbZv>jjkAd#c(+|6Ivmm;lQbp5cQMewnDcw3j3>KjphVpW&DDsNX6&OBC?|cxffg4fT6Sc'
'OGOAKCK+LFK#_g*s>nT@Wm(W(2A~@p6nf=ATV>g`DTMR;{rdN(UCvA1d0#kl@eo8ZUyp*5+%mwniXN9_{*vVg$FjD<bwU`R+mSD7MkjXOXU>pP'
';3iJ<)M>tP(5>1WA7;8#H$K2@wqKguL~Dh&J(MM<ljHb!etLcN{Ya>iuW7Y~>sEyFeqFU_v^b8HL->QG5o6ZSM6Lcp=2H_T6|-oaTwVaBeyQ)@'
'-g(sKnuN0w>WqZDvdMi*GQQWig_-&K-mblSR2xtsXq>>?(<S~)8|OlVC!PR~cqvdVYRtZf;0mpS@>jC@fT{E;KOG$cy{2z7+5aMbj5pI>cQhOq'
'veZ1Kyem}>0M|={ICkr;6qL3NZjnOJ6>zLYh}F;-UV|pMY|Wj*7&~?8yH8{q+uxC1fm^DpBrH@~8`srG+|b1de|1fOB5(|t;$t4H_)bGMdyv3='
'Y5d_`yi^C(<HT<4)>(SktSu^DozO$IVUFldt^-SW*j72YCr^p0{c^Xz&%(6%G!`VvJek-=QTzqz8Bs3T5r>GFZ**dXT<!{6l~CPh5a!(VNHTu{'
'n(s7``ngD?iE>Rf)uoG7h)h!<8Ig&GARb};75%cSKz>8Ibz=x-<GSsg!zqMaRV8}F7MdyfeQSfx84`SMo1NoOqNMzfOF$}>-;q*}0VyFbPqdUi'
'#`n@Yfef0fBsLO0qRS`D1syh1c}OD9575xK5lcFIk#3xz6DmJV5y~;hr~=qcw2j&HV>o0hzDwgiAQ6R9%BYNuQla%6bl{N*B>8x<Xe)Y^A7&~7'
'0Bc%E+xQyu%%6TC53ylP;h0Mqd%NV_NSPwrO>EJNn<(?HV~QihT-NBciTjxh4qS+C%xV%;Rgr&NdP;4X`!1tgW|R9P%yEB~IR)2m&JL#R+*q)t'
'*aBbv2wKu$<ZukG1}jyHb9{q9_zGDNp7~x7gIvL@ENqW{=7_Px+CoM7dS7Ms)W~3oh<*sf`sO3bVz;n!<eB4?kbDuZyys>b-{ZjLK7m3<D8%n9'
';TG7IdvnEKv6nMoQ^(qceYOmM@Bz`9dhsFc{VMeGV!RzGEbl-wqA7gO9w_z^;0iFI`4Rn{E)!jd*~c{h%n9rntXvnQFtH@5%=8^mRD!^0%yHLn'
'_B8uq8iH_Tt`tMrZwJx>azh0?C>n3-XiU1PKxXxjd<5O)d<yj>*1<7ip>xl-3~_LRI<07wBoUB#jn#<-i7I%qT@e8QoNq?78kwD8P0_6B(Oad!'
'_`G1l+!d9V6wk{v7t`uDu`WZ`rstQIc^MQ!2?+}weV8{68i)8zSxlzF%7d*u2apD{x^acLNmY&>^0<}WwlsJ>YK|PnGUQwBa|A0+gyY3Yp7)VR'
'eby<xDkM`Z`58;9v1Jvia`_nO!$}JWMW&VLRiVeDP2|%dYb2jp1;Mnj)>u>y9n;dl2i`m5%Vj83MYi`cP1;VnrY2DP=3MSMzw&bP`0KK^SIj5_'
'gt{ar4+^TlP|86-rg_BvQJ88tKjNPjzb@p}Dwqrkxf(M+qcU4s6|Dc=Rtssac)gv%)bF%Xpm3B;6gRv>@4m(A!Kz(lgS^#u8b9pzctYAwWZ3Ul'
'=fNi&P?8P{GIj2_p#>n8YorM#pI1=2Q|&Sm$})B$;?=?nloJW>DrFazHykcEufgS4VUXqfpt9-xj^xAUO_Tz46OW?!-IkJLN#|oNnN*n8Cix_m'
'^9S*z)-i9-;_Dl6bQFobD`&FGdw_@?<}#i(6oN14O~q=<EC)J2c=i}C6GA^qJD3&FPx$>c>5sD(v$U$&yFv<NyLd&$-<><B1k=r&i+R_Mt(hWP'
'uiPKw1GCGnM;TtTbdLFPWmr(W*ed5q15?=NN>gyBQM;)$Sz@)@Op$EtbDepm`%LwA#(xxk|NAid4?r}`j>`njz%tcFx+bq7Mg_nM9Nb>a$k7K2'
')K<0fB$`EfB9&*^Lq!(e@@mEawv?0DoMqKia@Xs=1-v*<HgC~koiy_u{j5;6!PFG!0Yy>8DE_-B=u0;{c&|W(2-nIRy~{vSmMzrIkd~$SC>O1i'
'+(jPwzsm3~=gr0SJ3bOO!!J0Hk2YlM^%7DpfsyVox47Q=USOdzhF!?uVsq^OF_qQJs0b%bVnk*hZB=f_s+HNNG<>G{vDNo+_PqQZlF_=kW~=q@'
'>v12{fyl15n{QD9UVT6WdVxHwDL>8OuK%wb;P8o!Jiakbb9(jfKj5}bNmyaEPD&07$0WIvnF=ak9ePM{Ssz50-{eV1*#XZX9do?w#k{;FpS9U0'
'dp%|re0Y>rb~H9<Tl)u@XoN0iBI70-?8(^eVSL1f{XV28rzBUDy+Q8dTt*cmeFKhxvXbatFz{lt-tqwgEIr-|^&r;RB%TSFmVZtmMP~+l9~38E'
'k+(u2xl(sNp;N%pF!=9q_53DtKAG=TVuj}wUrlm+@&5hAxy~5wxb5*M7!5|juq!6L$)xMI`yIdE_oB{F_@Y1Rq0?YbOeXDiIE?yXI}H2d$nQ)>'
'-C!izqY{g8^2sn4ljQknr;Yezc6Iv8IXTFjo?p+-F?4b+2U=n%#$}l^npoGp%a8>+r!cO(HgADPmv_%klf`zEx#Zg#Iu(<exiRWTvGFj_kv<f~'
'q*D1D>)6t{dQ*_i&7wKU+|s5DC-U9*KS((_e;q{WMfH2Gb@=`(9om&QDwMlG(Jcj5!wMGkx$XS5<N}8LMdfAA@N3M7N1_MFN}PqOQlOWbKFiZ2'
'mSPVhGqgfx)`McwbL{cZsXc13_fg*h^_blN^{8)udX%?U?Db7}%&u{IG;Vl$w6Ak|%w6U5jh8c&rK~T%lEL~y+eB`IGV9qMFIa5LB1JkOL|%5Z'
'Wk$=9jEGw6Jz0XU(ID$8gE6cFpL@(R%dsRGuGLCwPX3bfIWM_MH^dhaVD_UGe8=%OvI2ln_?3>dRWm3c%;$C}n{w9zw#L4EnxB2ZY;UXWI(Wd$'
'LMpx>^LL~(X}Xh-WLQe{O~)5}Mol?|R2nVfXUBXTO`N8XG>9(0Zc?P9Bl89+#zUNlnJOEy84YfiDDz_~G(K!r*%Z(??`<5Ne27n=7Z?t4LibB@'
'Uoy85AH&n2ZkKeO0P;RPBA68Ug91U5neu=K2A{U80}iK=kv4Sp5oURqIMHTWWRqUHDNj(8=bxOTsFZ`kx_n5|_{**Uirwd|Dg>#Cfm`vKPFFka'
'cArmIUw2lkFhf-ya^+W_P_ySQ79M(IVAVnlqDYK~{>1Bd2caKeQloC@b^M^)9<;|pXl2x!L=$4|L3h#~cKd^9+!^Ka9rXj~1|)=TZ_p8w0ea{U'
'gTbgb5W*jZV-OZlnrL@N@O3=t4x+FPa>IBs=|qEZ)XBy+KYf4n3pL3U;;_>m^oKpaJBgxj;sxW8*N;Y_HyTa)L$5dJh0tW^b^T%F589#cM?oYe'
'qro78kpyAChe@6;K3>X<QJt_e>Y}vL9`?nkKOFZl@Bt*6?w}j?BS7Csh+fp|b~+QkANAV<Z|sM|Nf1C!eGg%M{^28e9JuX)FS<f>geRhC==J+S'
')E|inJdN5OtV9<>EMVNd?zq=!kH_OldxBm8Z4p6(lL0n{leOX=hR~Eh7>-6=F^VSsWHK6!g7z@%^hdt%`axez0Me5n>~*~1IEsS)Xb=wj16c22'
'XEdBZqrc7GU`wM=0A#yfJMg-bZV2lPHAU2c>5Yezad$Kx3(@yG{Z2R>b=yPHkHStjg1^H-ZyfbY1voSchvun&^69ll{sHG){eyxevZ%DO6h{=i'
'8Ezj}sS2M+VZY8liRW~R<7}uTX5`@SHt@*k5Xm;>!<d7lE~No|%$xNL#Ia=Hqz4kEoGQlJaCjC|HC1!=UL?o?l`La<N!27aHN(SIC%{OO1;5wg'
'QBjIzN{+9+bdERLeqr{C^@<5b+*Zq#SG;Obcf-e*?k)VIKhlW~y*{+w0R&ZO%!i}vccx%2xx$=?JF`q>v6};Ic4R#=i|x-&H0)ynBCBaL`%rPx'
'YGF(pB6sD!`FMJE0$RrL?DPYLI%M(z^GPd0IP-(2IpP5f7h|6{dg)dtM^Id^e14J;=B7z?_RNn5^FIKi4B85l`vCOt-O<&IU%)K?<KyWiD^t0k'
'2tsR4#65L2_sQgjO%r;T7eP~IT>3PX6Jo9ClwMgwFl6TCYP;b}1Ex$`WgF=mY<}87V=pp7d<@em+V8dKh5?z+yi<)PDfz*4*T^|Lw{|0dVPm4~'
'bb8}@t5~M};qr#&UT_+wOo?l>pr%t$H5#Ux&u=?je91v4YK|7g&$me9dT-ZY?v;gj|3-oz0z!&@DS4@g5MP;~Yv(~%*J&e;74?+DUC3sWZJa(('
'=54l<;B4+O{R5#SX8d!u%TLSXX({brxr7fHO_tctcXem+!^%uw*k6?OD0k&9O~oW4WB{En@bnlO!?bZIXQB=zzdag<m9iKn=1OT7&KbD#RFECa'
'sGm>yCTkWlltTp>3nz<kJe)!J&Q3vyJ35;my?=B1%g2k4SGg%s6Uve+8==v!YvvS8=Qj>S;v0OPgg@tBilP!NRS!%jG;g*Eks`i3D$1dfnoIhv'
'>&3<$?@b*(MOhtkP%}v>Z*_pn@yAQr^a|bQKy}W4$q0?U=CYKOW(FG06au;%ASubv>@O_^Z{~Ac2Gy@EmQYEzPESgbY01JB7n^9g7RxTkxWeTr'
'uFT~ip7A7~i%3mYA%lg}MbC^Z9?QJrF4t8_uv1QQF#V+Hd{Hf4J}^cBGhXVGNR#autM&HuY?fas)5ic?z9au4YNm(>**yq(XG#jI-$<A<9^F~l'
';*4SFTMUh%$V8904+u@wj;OhY7c0EnkE^l`>Kp`SlPSVuCB|Yk)wYedszJLev;2+9X~fR{sN)%Y#u`3pb$PV4+bZJ~GKCzgI|_SqLojf--_GN('
'1p^C#p%n_6+X?4GwKN8f%TtijQ5a|~gT<iqjk}^~j#r?(PFRPPr7Q{^<rnkh<A<};V?ZUhbh~IIdgYcuFF73NCwbkRjF&@3$`MX{q2^0|7$sW@'
'x-Q>N1Rw-B$DYb>ns+ee%Y0DT=UG4J&wMjlqh=jzcOXS#luaJXwaA!+R+@+W&N^^atRoGvwO!G{?AJmu=O@P+d-))ssCh9Tw=8iXPd?b-lR0A}'
'H+A?P&6J^-JJdtwPS<1M5AI*yE`~C}lehR(!yiC%Q$g}TouFU{<}6-dp`#QHhk3w~+voDxl;t;E{#<Kk0AVtEyLjF<r(3dJ8VsvW&_jz)oYHzO'
'2_o)ZnnOLiZ5Z2@lEYkpZp#JaeXAUrZjTZ4hxKQ^_odXP1fOhuQ+l7Zq*5orj>@rnIXjynHq%UU=xi(lv7jnxEgP#re7<>*e3)Dqqph!J0pt2y'
'kgcTBYKiANocjlp_&lO$Cy30FR7|&<;{`*2s*7hQiByBR>|vS&Iv;5-aQ-kUL~fGgXPGz%WNh-$#_Dw1+1iEeG|+Fr^%cf!B-?Z@3H1_a#bfdr'
'L`xBY=3m^!hh)g``KTK2kSw7I<p&W+C|*S&^!~duM4o*+@X$(CRk{~XFoWQ0J!?ug498&`Ageg=rWvSf&zJV4L53GiEi-d996WKLpJn&rBI$$m'
'6+1UNVD$S7kRoR%#5X>io?rc*-PQnXC|zx|iHWdg&|o0Kg&m~CwRr_uE|u!+s<x!WW4D@BUbWiZpHE4rO6SBY^_p|ZQr=sTjHFtOzfqruKWu=x'
'%ajvs3OV|4I+w3<ApYjImBuPhkvQYv-idIz*LPx$KcB-y^*Pmmgc*K3pZ(**>=?00sU|#A*Er{1c-v+0z=2fR#MN6{R5RrwUQ0!Q53*P$`l;%J'
's^y{Y^j(oXQIs$URJ!OZq^h%{kLSnlW|!rg!bU8|G(hBl5BlHSKv7f+cHpLYp?6xL+aSTdlSTrizhqLG+T2>RQ8|Q4=dq&)%?WmmLdlASaWt%n'
'=Y>Wy;w2|$DiPbas0hn}c`0%?gD52Oy}CXErBmT2$`>Yf7Q{xYPn%<q{0ih+c8##e6Jm9ED;rc-&dak~MfVIfFP9$E47<?WUkbv8kzz_hin4;{'
'ta{2uk}N{o1~JvDa0N@s8!e{hYF1cBwc+oBy5J>V!e)z6-a!`=v@N3J!$XWD<oRcP1brg#443b`Bf&+*5XhXdM6@uEBCDf1f~<!3$H-_<2YC4X'
'LKnf~_L$WHaw26zcFP9mjhi0<VLcmlcUeiPwfC>Ixl-X%v_Pjh6EvNPU$T8nezL7)`Bu`YyxS2yA2WKbE@5oYdz-qJQhcoq867Zcg_nkn`i>0C'
'a#Q^#{M?MuqER5&;T4^#A5%KQX_h8^&Zq73b_dhE0jc#qi;!-T2DKPBh)jBKyjP3k?)6o1wZ}yulSb$l$r`h;#7ilSlUdJbk4JUN*N+M5o@3k+'
'c0pd|>a~O*U+nfltkKk>zZx!0+Z5e7)3=M{DZLgLcCT6}KUT<}K3EQlUc6+OUMyj87U-lPj~Bh|CV7N81?s-6OJ>g2b}ZOKNO0dJs#$c;Qp9g|'
'8f$GfsJ_|8X=;XiQV4mqOUmraY7qyNA_31k_y~nHm;-hl!IYRS=bW`18UkHzg>F`<hB&4`kD@qe<()Iu_ay#*k5dLYy_LIWq+1`apMj1uUq{$^'
'I7uY%nIps>=Vowpc6xN><Slzl{SQ$b;!c&P@S$73>D>Ln-U-JS=WkDcng4zEPfCj5&X%NB&vc#&d^&!lJS!hl&Yh0;(F27(iRtMb-5X8I%gI=f'
'Mui^$fN9BYcYkH48!USDAQqJ4=VD3Qh2CwF)fH@aZ($z@SNap|cMHw=5lGj7-{DF?sfkGz__C?#(8glMMg2)Rlj;}w%S+UIJdmeAM}16hebPym'
'0Z`1NVEL|R|G3T~;M^Rkm`fLdY%B*3Gn*!zq^73&rOl(s#%^GD=Vzzqe|N3ZAiFZbiv;spVd8o%a%T(N19MmNG`-xGUbLgX#)fW!0c}R|GAk`m'
'WQWnFCRnty=c^noVozQ}&0E|qw9gQ~s{=ZAc4hv{-Dl4VhEo5tjPns)V8|itmh<w4lDTC_x4vH_e$D;SEeq8)-AG=C9dggAN`&eKS=%&t81^oS'
'N_es8XEEO-#%?kkRtlm$FM9#u_x5TX6#z^Mytgn>`1kV2oGA&(df@pzP=T%7xU$qt^L|3uX67g)_Yb`+LcZkufEK>xg<+YOki-f`i{c4Tq5b!#'
'S685o<`pjv+=iwM81HjbszR%rchWaG9Tmo_+>8vGuV!hm2l76xfs~OpbVj#fJL477XE>7=TA)SOKsu(1upxiMx_I>l=cS)>Y><@mREzR&A*(Do'
'0rTLHZ;|sm#@bvQ{~hfY7w<tUIhnsbIz7u4)^ZXCJvxMjvkA%ADtVr7dXLH2C4-L2$t!gP?dx3IWu5n~UhR{Ftzq7~R9@C%#VU0Sl75B8rGgKU'
'ngrCiY2O*%b3{_*=+($=<E{1zu&2s|PrE3Q;WZNrP<s`*0LEfO$?P9T$JcYygf{<pe)KDV|LDybkW==1p?1oB5R_YilpjrRf(uE=U9!cv*0&=d'
'=`lteZP)5*F7GiM_T4;LKRto}o?idct?+?3PL@%8k18WcZ`@R;-EJS^f4Ecf4pbE`lVtPu3M-s>&t%D~=lf)tF}HABzmSwV-3GWvlC|uhp**&='
'PLX%!!_OITEMRFDwK4#egDxBU+0pgei_7<Us<@z8I$8Z907?f~EOv8<D9`P2_GsC*+6|R8>(1XCqi!DFXGi~>U0%5*_BPp~T4Zt_{3M?1COnEC'
'WiDBylZN<j(RX}V0F*BlI)bsZb(j#Aap`)HuP;``?BF*}S|EnCl-Sae&UFeQ+(Sp%W(q}_j~gX3E>&X3aqkLOS(d;n8#JvL{??FyT|PUzvK>ko'
'y^|=y5IgOO8LTOcfoOl3Z*h*kV%9_oMO{Dg-=)}~p=1gwx6DVgR+mTcBXE-@M#fH$&d#jd`c1s3X}gX$&&_0oNw1)-r{-!Me+IsN&ze@VxrN<7'
'&GtRLdlZi#JxvFlt{lWF4$~%QF70&3xn8o=g;P8zavM(B-0w0L*Xg!R&omC$+@UTRqWxYC%X9}*yrJk`UE$5i)tYp7H7U47x6=|cRhgl15BlwK'
'udKGc+IMl503h?lGXocQD4ZZufF$+V08>_7mA0BJR>-6?vtV{55PN+ZUu2A<67-9DO`$C)S}x&ZVDRiW6tQQQ=SOGS4>T`Dd@l}Z`mc})jn(hb'
'Zn(TZcv>gRdsPsVqv;F*-tt+6E8z`d#%+D-20%q8w2R|`w^|)Ab8LbF*LwU{>Xuyy%Cw0wm}!$M+mcwUosqNKI=K$&h_VK1h!uB(%Jzx&9+QP#'
'*6EH$emL&??XDL_UU$@)1U~$lc>Vr(I2;6%sN46)ez?0~RvM_qL3dIZBA+`+KV+A@(xv&-Rr)INfcb~Zi;K4kKpraA<RMTLR2P!a0sY%R^8r6)'
'mjZtM+B!XXK}UGf$?vj&ewD(vi07(5lonOjpm_5L@3OH{i}Q=)<BuOsGhCF$DOuAHGmC@Yc=zbBB5_0xFvq$q*_Mjb^WtTGL^%%r${j&*ugdn>'
'x>hMdPO>y&<RUUHGp2BU8=Y3fJZVFxCZ;p`bKNjTnfRmu<SVlv@TTozF^v#Msu(7$eBc3>;V0-1$M15qB|OzjXgXp@R>-oE@wTR~_1x$Bov9g`'
'msHVQ<}_32vHH4l(~m>dp}jKdWI`^yvkpb2;n^)Aq$ms0VUgSJbbI~5a5SEHegG_lJ;&&qYV>AwXvp-ZCj}x}ExKDcs0VHc^X0@(mCTVp8+V8j'
'Hugz$xrmdwzG?MOjo$dK$c=r%fzkY*9L7<?UaSZveq*Ji<eQQC3JN^R#dp$SP+vu%lOfs->EkAiV`a4bmBc8Ep87qJMTC1hr93mNC=;?cGDu#j'
'`#n)cCP}p<9ZD(Se!=iFH1vR&F?F|_sEG%vAiv|bnR4P-B&cjcGN`GJSFGs>YA%xxTr`M<%u&P1#mw9IwEc)$V(Bx+<g;k<!H9N{3g&Y}`T5+{'
'k%#M)vdgIBxYp77e#;4C@C*7ikY0d(4f8orbRE;qRnZ7J_hg-#`^YLq@Q@&8!`9RXO3VZ9c2(Bs<L)ZO=HIz;4BAnWaxEh)wBP}n4U33anEqgK'
'ZOgUoQ98{T7HK_7GoG9Xr%ynO3w>3APkOH?$@b{-myhoON9~+R()h@_6g6OM9eTEAN$xfFC>XAs3!l}C{msaCYOH4D9FW195j@KytlLI6%iHnd'
'O8zhmsMpL)=}KJOc7GSo>=0RIq+_!vab&@TY`0Ir&1Zee>n(J7?dasr`91+qJGQHpz+*SQu|Qg1E@wa{jwsEzG`Q}V`A&s%&B4PM%r6tg@;T--'
'ARpCo(qU!8Aj{+xrL>xT0co|vcTl1zwutW^Hl=q?%B&ESA4odd{G4S}=FCXhg#qZUlRRMpA$gS~<%78JiTR-wt0Y@eb^)^fhWGgDd!WN)1>Y#A'
'noLS`yM#5(E<}(?lQz$E-KCK;$s^&T;avU4S(dXRjMEjyxaLwO<vawUV7XcBaS!;G1W0R9yvl%gDIUUm-Jv%ON1dqO9kj)8G@OWuKk4>Ezc=!S'
'VI)M~>vj8h>)>$M^D&!0eD#MBJWqVedt}D*hd~!_L>vz$lU@%G@q-a)VV(Y<+wc4S(3?b~kr<8pT`w4nF>63HX@}imZ!{eC$5DT*k^~s83aGpJ'
'eG!hKRycve?e@^eG)==`BD_v}&>2jksOR^4qi%NuefPsb6pp*&j_}&;sQo7g_W%9^c_o)3qSsUwYpG+-8JXqHcS5r9`35L(T8N9pHLhD%gI@|>'
'cP|n$XASI~bxJNQKhqs@Oeqh{>sM7Cu4j3%FW<Xr<P|?|IF}9Qq~V+zX}4c7U<Do=lQO6lXbwW5sR=_fUZUUFLQtM-^)pmXUF8=Wy-McHUQxRE'
'68lzJ(>olhbS$RjPX#chVXRYi4X$A((}^E9`NORYP&Y1pC7&kFWnf&2jTeH4wX#Y%P`P)?tv}bQ9tV%XCGZ2sX)21?M2e``__2)Lsp;n|H+KFG'
';(WfW_ZKI#tdL5Yl%>wXv%+MA8EdmRGFf<zbzSY%38Yr0$~}}mmAr%KIva1vho~{qVao2LE`~?4Yg}}XKLMu4=B@5D*OGi=%oSw5vEMFVm#Enm'
't2j&Sw`CXmhRnv<>wVe9to6wEK#MT67XcHd%|D)B9lf<83W-m(A_NU(7vpCtJo^Vg#CSe`Q!gB*TX0`Vj%>Q~<N_pQZd~gwdfR+qWcD`>EmRXF'
'u-2Id+2+T_wz~GTu{{jc5R1X83b1x_W@t9Gd5QN}70a#2u~eE!X*DXE=eriHx){-ezM*cN)LhK5Xm)Uu6}WT$1}j_Mu%^B5m0Y785mZYiI;fi|'
'0sF5JEv}C)uWdJtlH+xI+_tGfTBr!UizD2b{3M&{W8TtYCNwCsofYS!<QTWYs{<n+ImN$a*wUQKt!JtKGdicU|JQep0>t%SPcJ@R&5y3pBmNp+'
'TuBAWFfB5(@E4-sd89H}6NTHEzuF=(IyZGjVRmJ&E)8g*kjC9fv9aB%9c%^gl(%le>EaiF%vCW=UNSL)jY(~oMOtN$(Mi{SvY@8S@zmv^lt@2y'
'?Rz#UGac^YW3DJ~Kdv3yLDo@xzm>|tR8?zP?`y>z0}W?xl(sG~HqEol(~Ob`Pms+BtY!O;E8M7a7<Qk)($9SCq6?s80K6Vb$h)=84X-j3;C=_D'
'd-6~BHSlGvQG_~T4nb^X1~P|w(%O-@L#iu;D21Fp%HlvD%%*jIYO>m&@J*{$%5si5KPkQbSlzwRl4*lUINRm^UshWV0T`Se66ERzozjUG;Ul$%'
'*Z95@m~`}q0VyEVzs#;n$z0*K<f@1xb4>Y3n%5+k^jno@<DSFOE?cZQWSBF*=i6;cW52Srj~M->a)KkMca$puEcVgLZs3?sjh1v>-Yry=jsG?K'
'%r7_7qchqj^NSC&b9=8CK13wasLbK|EbXLadTRlGl$7C5B>{>#r!BiJ)BQ+ii_sq{yt*nbG2iFrWtH0F!&M<m?RV<RW%bItlHot6t$lu6UrSFn'
'4gq#{6xGYOuoS6UHXkUqz_spkx4DO#>g&qLvMJWi7SCxt6-0LXg9<_WK~epm&E`-;Pakl%(2>NmZiY_*)Rmkvq=nD@59o&L><ZA9iAvZ;#$evH'
'<Ul!0qIRtH{Fb!H<w)XJd42Yw^YzCcHFqNhgtwjL7#F>Utt~IczI(}Es$0V7vJn{jv1B*URMh&@LrspYK_(vB!R*yqWOeUmM`xM0t<`K9>!p;y'
'k~@<hNjcxA^kC+zof4rPy=;-p*N8daW@bs)P8!l#G9EFxnc1b_Yo1L&9y!^Qaufm29SLSUiO;t3x$#KhljC?J1^ek&6$*W*EN#cFEVN7CXom!W'
'HK{{GDd0EzZ@<p;q{C9>so~`Hi^CnN$LqQiPa=GqtY=D1geHlf<hOuvR;z$=gm!7ekd(VafLH!?iKKsM{2-B4o8aHZUyvNh3|=aYufpj=d4&MU'
'&FWGLzD|*i3kEey)fEFA+Xyec<vly3SZSQ;Dqr{wGzO}Yy`K^|>qN<Tgo|nVNI{f0A4(r4c{za-Z)A#Q(9=K5<AChGM;{&f>7p1^<TwG!DgoZ^'
'V|*O-NC%7SpJiHQ3aJ3dQ_2&vuV934lM6uuXiSCSuLUj-9-UKumFN9;7JOfLpT4)?)v1r|+ls$8QFGn4?*G4+McKN8c-S9ez+$iK4Lael7e*LU'
'2#xfEFdBD*?yv{V3_5t?&};jhe&}__(Ll7@<FGF#{h^gR`5PR`Fk=bEvhpTV0%%imNW221-xr}j8T5L+$Qum+Xu-tudNALhGwF7{UN9beL8mjE'
'^g=NX`T#`{M1!F}81*|5bft)}Yh3G%?T))JxoGT*;W%jbpyA1667_-s5F)SF?ReqPZ;S3E>JNh6IG7CKl{cD<018pRGZda~7q<X52ypKW{HOzf'
'9EAd!^u~i|FdFxVK|5?mK`@+51^~%Wgk3;DO#KYY6nOx};i&J6tU;E2ph?f~z$}6w9EeVDBmigo<8C;Ny3leI^}>GC9k#t-081LR0f%~{z6iXw'
'=(pjkCpx-Ga%5<7PIPQ|)Q!5rpNwF>onh1tLf?bc7QqlOwA~&E=oKb0n!sctujhGwuhSEw@d%ba>UR2lZ1@G1{2DFHr|&;pToRJIE{1qeeiPh#'
'c!UE4deK5De2yEJQ{^v`fZ6)(53sZ5L;~k>>2H5%@Xk|d_3JIP6>(Cx+aL1TD{g<l!&1rbiygCG#9iYcYB)ZqfPY%@cm}PF^5~@|8-fxrmp#{#'
'y#Cm$C?x6h6~((rerL98IT5XqHXJq@{rF?N{Fmi*tu9V2-hrSbow?*>bCsg4Zq(dy?}7Tx7aAxzO85UQmm}Cs*={TJEt|QwxX1J4hsV-H*)~ea'
'+gWZpcVuD6k#@8()ZE+^=L!aNky54*bJ%Mk(oee@`0nlP8eMMiu2{?UrX(9G5W^cgkqpPGm9A;syhqyBjrLt6T^7^HU(nD_xljvN2<!98+=q|y'
'F5x%w?>mep&(`8o-AvMB(%?ps+&47wE8I8sv869hkk9HK1a(1Gv4+Xvcx=|I-2Lg<HODeDiLCTSDROW4y*_7VV;}cbG<Y_&m5fSMStjkXUyPuZ'
'rX2a9%7|ko@M)-<zN*Vqt7Ed~mQFRKE_TXNty=CVPgN;}h>UYWq2i5c#s#)A>5<7hI8xBo(l#bAQh8f5R#!XAY=FFZs=%NJ1_hYzPVKoH9g{pe'
'HE0R5_gsm6X!IB7QfyOB;79T^+8B~#bD+!{=xwuhSP>>4LA>cSUVcV51H4rouc1xMBb~n(61h%9h2H4_!WHX~Ib*xR4$@@prsjFAaW|mHSHsaP'
'=nm{l*2d>^Ob#@!<v-L*Tae}l%JV8M5Qn^IFS+vf_CkJ(U9x;N_gN)%ueNDYHI^AB^D|@0laUJBe50>OHz)+!z$A-gtBv0J+G@ivdD*MimfYfK'
'm~FB-X`7AV$zW2J!sY6POQ$s;_Gj#_;!{emF^cWW&QKonUXp`5m-e8L$-9KwmnTekP0H@9G)5GpD<CUb5~&+IMy4`PL$T}9#>jAUMJ-B0@mKOf'
'H-a9az%q-1eA(9xn+Bv+7*jIM3kj1jCsXR`IMnjw&f`hR(N6wacoshBx~Gzq2$jbj9MZKf0YEX#jO&#o0??oKT~$(bWr=R!Tdyst7ZXPqH@(`s'
'YsdT$gtYjau<(!;MkS5T(ia|*BB0*C6fPAtlX_bDp!1t{m-MhR!Fm;K{T4bRkF<)0wy$nUEHB1G$pOLJLLSgp&f%q@5>#b0(zYg--VIzSpqX=*'
'gkRal^|AMyj=hzYT-(R3<BNBo!U1R3Ubs4$f6fGKIM6!Y+K)GMSv_5lMkr(ObiTA0kO_Yf2f{4HnP4rkNQ%SidR<LI<%Prb5=x`5+--2;V@xc@'
'!m#rB(COz2Yl~gx{iE4KC>J@V4t*>DP!8w39hdRLFoUZ_&vGDU4#iU~k+G3Aozj2ng)3BEanDoTOnPa09g?lK9Fr<t7A#a^aYJE}w^+<oqh;u0'
'-heEZv+N>di`}Eh0(7i);~s3&^#S1Sfxa4<6QyRCBbP?V>D!X=?p%@y8%Koh{QGL_^N;_P_>K2oy!>!_(l`cMv`!ZI6BF6VOn%KK-v4cehz~Gh'
'2*#WD+mm6Ay3sw#4p9!JO1NGc#Iaj{^+n6%F;%>2nVj4JhSb82yOxdXl_@_16=yTO*ce~SdCpf?Lkwqc0F5%8Nx0!}03H63(4&-V8i4quVED50'
';^rHpKY0d?wk;VUtjegixWqDXs~M(l*Bts?LpP<TfX-r|*kg>1M@2brBi@_c0DWJ_Jg8swdUdC&afAtv(H_475`9xI4RA?8$o*q>oOP?T!AbA{'
'Xs)%0Z=?WmRFLJf&U1UYR!~_E&@)VO*4B2(X}9t>P0`km(&uF`&m4?*YClEIso<$mdE55O{{aUggo*'
)

def module(name):
    value=types.ModuleType('verified_purchase_'+name.replace('/','_'))
    value.__file__='/verified-memory/'+name+'.py'
    exec(compile(SOURCES[name],value.__file__,'exec'),value.__dict__)
    return value

def modules():
    global SOURCES
    raw=zlib.decompress(base64.b85decode(PACKED))
    if hashlib.sha256(raw).hexdigest()!=BUNDLE_SHA: raise ValueError('PURCHASE_BUNDLE_CHANGED')
    SOURCES=json.loads(raw)
    if set(SOURCES)!=set(PINS): raise ValueError('PURCHASE_BUNDLE_MEMBERS')
    for name,source in SOURCES.items():
        if hashlib.sha256(source.encode()).hexdigest()!=PINS[name]: raise ValueError('PURCHASE_MODULE_CHANGED')
    R=module('runtime')
    def algorithm(name):
        if PINS['algorithm/'+name]!=R.PINS[name]: raise ValueError('PURCHASE_ALGORITHM_CHANGED')
        return module('algorithm/'+name)
    R.algorithm=algorithm
    return module('preflight'),R,module('derive'),module('image'),module('common-loader')

def main():
    report=dict(status='purchase-host-preflight-incomplete',stage='verified-loader',sourceCommit=SOURCE_COMMIT,
                databaseWrites=0,servicesStarted=0,servicesStopped=0,mobileBuilds=0,executionReady=False)
    try:
        P,R,D,I,L=modules()
        C=L.load_common(R.ROOT/'operations/deployment-common.py')
        report['stage']='read-build-receipt'
        receipt=Path('/var/tmp/ido-purchase-image-5oVjgCyx/purchase-image-receipt.json').read_bytes()
        if hashlib.sha256(receipt).hexdigest()!=P.RECEIPT: raise ValueError('PURCHASE_RECEIPT_CHANGED')
        P.inspect_host(C,R,D,I,receipt,report)
    except Exception as error:
        report['status']='purchase-host-preflight-stopped'
        # Never emit arbitrary exception messages, private records, or command output.
        report['errorType']=type(error).__name__
        if isinstance(error,ValueError) and str(error).replace('_','').isascii() and str(error).replace('_','').isalpha() and str(error).isupper():
            report['code']=str(error)
        else:
            report['code']='PURCHASE_HOST_CHECK_FAILED'
        print(json.dumps(report,sort_keys=True))
        return 1
    print(json.dumps(report,sort_keys=True))
    return 0

if __name__=='__main__':
    sys.exit(main())
