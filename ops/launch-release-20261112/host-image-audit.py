"""Authenticated host image metadata only; no containers, archives or builds.

The CLI verifies embedded baseline-authenticator bytes before using them. Docker
Config is inspected only in memory; stdout contains counts, booleans and digests.
The bounded archive experiment is not proof about the authenticated host images.
"""
import base64
import datetime
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import selectors
import socket
import stat
import subprocess
import sys
import time
import types

HOST = 'ido-staging-app-01'
ID = '34bcd68236c945dcaa6c181b1d505867'
PREFIX = 'ido-mobile-candidate-v1-' + ID + '-'
DOCKER = ('/usr/bin/docker', '--host', 'unix:///var/run/docker.sock')
ENV = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C', 'LC_ALL': 'C'}
BASELINE_SHA = '1be80f988c873e18a39b4a5bff9b2c7204fae83517eb2e5d017e7ec4fc50c896'
BASELINE_B85 = 'ABzY8000000t&4>e|O?IlK=B5eA)L7vkML+gpllV??@os>?V)_($jm{JU?U0iMPRKY?E%LufO|Ml_XoTO}c01=Dq3ImQ*TLmFkyD9334Ecj*fY)4+97X1oMR8pZIuHr$vwX%L0R>xtn7$tPnQN3Se&LYMv32-z!(4UcWt(cXw+BM6f%b5mm!xt~~U)oQbFy*H9*7rV?@?NgQ*E4Ge48-DPGdB%3PS_jDsfOv7>PhvPRGuW%M-T@MxWxS7))Yv#dnDPm0i5myol=t(T)G^Y?h#6qy?OfIr=&&!$-KEZI%>bY6E=??B!C*}QthI6ywhlsOZ9J=XbaYe;Hrpsp4JS$EBX;R^<r~bx(qO~n`}42CRz4%r>tH2cgGfI8JBdR193}E8&VVFHo@~M-b@JzZ);-;CSyJ=kXk%=h6elu7%RRi-YLk&MFzTn>mFxBTC#OC4qI>4Kj?;5H{m!c6owd*Uz4LnQem?myT#lhLjx+1WuTFdn(2fHyYB@oRb8iE@Z`F;z7?V+>_I`Fp{l&;*qmF&0B(y*bwrgkKirJb0v05kXlU@h@YrUS-Yvbv1{!bW8Fkoc73$5*5e76_xhlusr8S6RBYoDLASAGBd;-bIu+x=CK`A&Pa>be)q_gVMcb-L%BKI^tm{qu9zU$y%kzuj@qR}$RSKbPYL0PLRkPP-Rpwb}i6K3q;_Qyu#f=E>(Ebzc<3JN4S+Zuo9&&&Su}$^BBNR=U|9S5m;)1}c!_n7IrD)ItHMH)^x_<lSUCynP$$E)4vDd97gMJhP+)l(}f1pLX5Ti*74E`5sJ3(l$HqU$EX;&+GS2SG{xRw8MHAe*4Vpo^;PI{L@bFw13v_`s||Tx_+nE>zw%)PS;tv{geKQU$4!_A133UPfv0zllYY|+(fHj&04M#dI4?-Txv#(n7sz<^XZ8oM7xL7Y}BsCH?#Tp$6$dJ{<4cwr{%bAv<uTj61B}?%^#-A$=&!jA|{!na=B4k%pT^~V@WmNKRfUASijSC&QALtbKUb(@3i0dS^I>YowJL+bJjaM?f8DTbAHNBPCKi9*Xy0Lvu^KXb#hjh@UCZfcatUU$kl0=ow?_p4?}xrE7!khubl45=~;i}co&{~)@l1Nyk5H-ezb2Ux45pp-EOz>fBHC{Ue88j+}}OzJ4|vvA1@Zv)V2Fc(`0&c3(`K)VAX0K^Fi<YvI}BnMxUC78+oj8Su^0jz&FAO^wTH)ivPt<kTBx|=wCLD<0v+%y8x5CIA-j87NcX9?&46YKnogA&U(~ty|6D{0Fs=VawyOh0NE(P3J7cg+5ct7%&il|Nkc(|CA)PBYx(*u`{sjv`NZ~31MLH<c7sOcgZMzcR_I8pgI*j~)2Lq!7vtN>bZq~9F`L?>hx^;fHINKsLWh9e9|6D<%ujPEXwjm1muw9|2)zQ&v>R_wvM~E}HocilC)w-*GE&G|M~;^uotj3p`Zt(Un-*%nMA4@KCs-5K9w*FpqY$h|m<|LE8LylTGo7Zf(z!+8z1?P;U}FNd#D;YygJp~$oi$iy8w~B>##txuAz?6!1CBs4Fzd}aknpnJXc&Wm3TXAa0SR1#&|jmuH;L9wgUgOU98C0_N&f*<gO`B+0SeJ$T&RNZxhWu^j{<r?`Va7Gp@CPW0!=EPreOpL7~YshtXU|({%v3=8&DOReDA?tyMI{Pw-ea#f_-kZ0ko0?e42r9AgopYjLW@%tzm*w=7X|%^GOa&txgIy?1lUh>mB@a1B%e};UAEhK@eG2=xt4A>MRX#b8ykj*{G8G8F1!bE%?VXHFfeAqf^El_pn4+_EZs;-!yb30I5e%jySK?q2s%&@d!w7zaK8%>ze}x36WWWAi!#)&moJYGC^-}plO;+u&AGP^)MaXj$uzJZ)gS@jk1g&G!hXn0B;s$q;33-<b=1t+B=|NRm5|E_xYyQwHRu!5O!wMU?HOEp?X4qR*<qyVrmKyCHj?_*uPOLsy9MX04a%b_WiIh4?&o83071ePWe<N#}cs4&fUh`I9rs9rhs6Pz{7ePZ%PSAVmVuaGouTNs%1IHH{ju~IW?LFsYdjP1;PGgOdvvtLx@%)h&L_`h+Eby2CD3~TZlg#9&WVISSc|F#w!?0D1nbB;IYk$dB`A&SuA5pfyLHI651~qN*LUS1m6}sOeIFa4*;E6WvL>m2WIg=NV4mDo9S*gdH}&vDa0+{fQJay9nofqGvv}jT`b#1jbPh+hnqw*YQ`9eR0C=aqG#3)b7O10(aeD0F0gHlJKQiz2SXLs%kskMyDFymfgbAr`d3{V>g*%F<BJ8hEl!cn=<^lqG<F0w1I`c;2?%B#ZHq<!SoH>NIBFNrEpP~flwdVf63@p#^~r~^eLq|llnxFP%M3wPG0%2ifY~PJer}~cp!vnn86{<}8U)-k+;%z8uwsA|GeG2wXpIptyg2J;2)5IgO_EuxpMYaR=Ib(MwWVikgSObBYJ-JxJepa!l}V*o2J{O7R;CMovhHt(Q~S!M0IF$Z@2ClB#K)?s5e&?RfAYETEuRU@aztxaX8UMClrsA;hEPq+r+isl&qe&g0nDo=mQd@>Y=RsC`6Wj}#8N5_a|_kqM~Q&;nos^vHMxKWbBm{ZYVkoKw6jOY?T`(6$n4L<cWjRUWIeOgJi_gp95r-Xgjz%NdK5jL6q|IE$@Rl@ax(#2$|pQ(6s(ZqNbA6UpFR3bj@40>Ejr2}gJ%m0HC4<|udBLKggxyzayrW>p_?IqkgJicaT|oVL?kaQrix%3Cv-uMG;Qz`2r!5cFp=*C&<ySxt->4}Cl+Vg;5}QT8f*Cxy28M@*!Pkq*8(7&=w`ud9AW&0?nv?yY`OCqVypYY+)ueOK;>iGK^TA%HbFFfg)#VQ0elD(K!<=?(PAcQC8kz<CpVq;%2!RZij5*AeHDc0X7l_*m7-}HTI!^!0n0NoFh)0%Fi>know;TylQR`F9XjAbaw<z96p~VuK~VBge+-DS=syHUr|BV385liXl|d<z^Y_9j5MBpU&R6Bxnmqf}E@!`VI3gXyu~AZv8wV6A7*@&jydN+O6R*dhiFaRG;;ki3UlG@DHG2GSOr{3zhNUl&mu()oKlZSR{0NnDq&bk9-T(mB!k#QflR5PSFT~zp9)vci{IUx?)GG4znZIfg0RR|ZFK1w7W<O8IbH#r_aO9HlsldY<>r<7m;v-;!sB?aPj=38|AHV1f0;h*T$jxW?Pw3u0Ie7yyoLRw31uMjdJgD@=3KCn|06UFL(cH+|!ObFdT}G%nL6a}&T#us!<ikh`RV?Y{vDaqy5`<Cyf>ShAhBZ}o)ymRAy7i!7NHRF9BwFuMW^#c*PgDAzk`ig6#W`1t+3mwp^Db3ti@`-ruG0<Nh-XydQDV*P`Dix1{ipH2{4JxD{4kx}%x-UIKg;*)+u8Wz_*#eOabVFFY&1B;O+G`TLbRkz$=<X|?m^HPOxeV??+vsS>`g^38oKYE#(RBrL=F$5uoV4A9T4BNFuRW%#`L|0;E@J`eR0_~HLgJ2j_DB`<?<u|#a%}ULnx(2O4?~(i#&P6c`-KjQJ4h6Mairl^w@sNMUL_;xwJKnb+8H2flLTDY5xw|QMcVzB$4xlvqdL>Dx;Y!N&9|a3(ItWArcynz%ifQ>pPA^ryK|(ir(DmiA*z>#uxJnd<^*45I50t(~v7|D2w9?#CSuBYL(Kf$YaIsC~k)7Y<hJ&yZ%REb7VqXoT?<NB7&p&Gl{I!ahWNZkKdVmm~Kq+Z^E49AEZGk^b5fne!_-MNqS{atXY-ftb+kJ4I-tb&X@$hGW;Sql=Bq%WZ#XK!_ja#EJWdygG54j#0uON^>_u^gmxK_lQO`SiO0hUNG>l~<}q8GpR)KZx)(JF<vvJx@KsiGDIZlDMl&|_OwFK3vl6MU-w&tn#-q}?f*Zvsw%LTu>_~<0ccBHUu`F2%?$yKI&flbV8i>h$5VJA>F}{FEmW0iAVGx3jDQpi-!@l8@<y6LhG<!=EnSa#4H_H}AG}0!@`*J2`K+(;#!zBOWiZ6{^e}k|xp}*M|taxBvg~ve2SlLXQwxcUceynL<&)`8}N*<x(-T;P6AmzCHjo7>x=UI;Dners{*eG|-)D{k+ji~p|tx~s3%b~nsc{y|_uPjH*Z_79|fyg@}OQ{#AVG34x8qe`IL6U$euYW6%2Pvb$*2$s*w02ue6_}Ld6nQ}$PNtM7Axuny{*UPO9|O!KHk6>5g#!KjBTB<(XZ^`6c#WBrsxW6d+12I1=2-_x3f*!0ly#;1608v@X#>ucvOZ;N=s`U#&E9kNG%P2vw^0&&F&mXTglkw*u$=3{Frsef`3yVRZ*U7GLc5p2_{QNd>ax;uN#R566}}?#s$^{ZaXBC6o^QQT36vN^lqk2OOIwY~pNyfDI!e2-b+BSFh|hX&Y(!y^OjA>KIr1r=3%mOOykH~8k(^ovl||tgh<qJ>9^o0!m_Ei1TpAKd1najDEHeuv1_NaW9ixSoVfG=4qM0~A%)oyWW;HDjx<kJ?vOWl2^?fuAPa3!E66rHj2nq_V`Ca%*KsUOZEEbd5^pIEdeHoMbgp@LnH6KqhEB9(SJ3%^VptHM*on-G9V>ByD)Io{GVhYh00YcL-)v%^f6_i$6pn}@q;bf(%cssnL(TY1?6<5lDN+@iMtA0o?Y1Zv<LWo4K=n;ND6s=CLl>IG*)^^jdb;l10j_TjcJu*q}0>N_=&4H0&RzMAeCz-LHyJQuNM~>T-oR){UZ@71d!er>eoH#50k(qj1BnVCMw`r_)pqp9T6eXffEbe#>qMfV-%3>|~{jn~_)}N@u+F60{;Gs+4rozpCtn;t+r-sr;x&UA6L1YD9WXTg8K6T5DHbAoarJ)sc0bi@T%e-YiVDWzVO&+dt=SHH1va(ACb<CH(M5!Nq;kAA(Tz=XDJ0dcobkxM<dV(DWf<D&$a6X<ct96v`fS`E8ZJ-ai8G;5FNy=W+>IQ|i@wPj$lm*pr4f5qw&&SC*;D10}P}SlUu4K>w@pJYpP8P6zhsh0L#?j)HK?#dr1D7S&FHZQ(M08j^4c0~A(a+B@Y=LCZMj^*yKb*;<_pK9n*PsaL#pMuDrz9B-#Qvki+oIyAO~{gdx`v0!SUyIjW7N)V2$ocd4^$l{&d(YZg=s~9T~iO*VTpY|pM4llhtunEp-ct>On<jtZ=BS9G2=Qfu)BP8T7J8A@$|LV{l<?(DdUcZStwpaYc%h5eq@L)$}|dD>Ev84Bp>vY9ikV6&d?>QVl9(V{V;JkZd@z`RzaBRNQl-a<G)10qui2(-TAlDqRP`^oJJyXXy&{FO<u{T*&OSU)WV)^9D&bQP&z=#d;Bid4t2`34hYDl*l)bHP)H3gTTnMCvJdwOi?O6D;ZcysyoLTv2)z2W@vTsrqlj!KA{<AwTlml@$+qAZ^PX9Z-7>24FHaTx2N|B-6huG@&HLH%X7VvBj~(dhm1no~uA;-;a5}jeFVr!plC+Ae$?ZsVM>mHX8@cyvd8%a!9|_NWvmMhkK<2~LCheux8j8CF<ec+M3SiNmG0|a2fVRx8VBHXv5b+Xd=!<tG*gAExqg#|O5ELg#Evne$$UG_si9%X@ha3#(8?rADd0~={B13!t89_kSD)RQ|K?O-bb)PPyj!lApvkP5JdXJdkDmIZLMLs*$EZKBeEjaaw4z3T)C-8ZD%4-CH^Kpng!*dWMP56h_P~d=A2n%0>I0`pBef+hqm}cbpWB%dkTe<iNr{xt?CZaZY<f{Pnj_Sk?o<k7-WbjCWf1EG}HbQod<hXzlKh@6arxeTz6@g02V`*7WChBb5_n3dwiV3qs26*xthnrDu|KjMg=kMrP`8pz%@Z}aFe_4_n{DeogLs4I!w^Z0(S!Oii_47KQZ5+G;0%SAZ!NX@~uTCSqkP7=!H5F|_K0?`#VsqX{>%iUXt^#HU(K(O88P-h<vH}7gF;q-J5a%2n;o)S+#p-9d6RXM(ZM8_yjH%c|7P?XTnt$Rhxu~Duj<|A9<v<-R2)25eh4isfBAeAIX@{f_SGSYJ`|(^YlO0zUZpm`Tx~Q8ZczghCN0y=r5cRa<a-lBof+8BGu&Iwl70t1{vmy%|xB=stfTzY`oh`m9Sc~Fry=?0DO-t~!Dm@8D6h27FR`f2&a}?WUCg$Z6V+)>VbNlbJE2WO4OsWhLXPX#R%|2?XWFkSSWF&!C*_ln)G=2<QKA^~T`q~hMuS+m{90e-z5aop^kgy-fD59^B6*4LJ1gX%FsBV?{pw66egJw`zAq{N>H%g^IG8Ns!<43;JI{Y-U%or6e@uunumCBw{yTYH$8_)$-n?pq1%AFTgI|v57wGw%<nw1AS9$m{?JDZi~P}=uWqfd5q>$q?lpylk9Vrf#Lcz9#LMtVh_;}s2N>_TACWxmP>OSVwW8V`^ZU6=@%=mjalAOk1(jHv;LL5yoFbz<}_8zQ2>2drSiznB$?ncUU_CK$26-`g_u2kYqX5@&6aCr>5bA~h;|7`W}yct?UKKMLXx6mm5MMF;#3r;G4HtG1qK%5K}B|2?*_hD$bOiiY0vA|(`VC8?nl)nPxab{6SXA^Cb~-J8OqLMn)-0zWGc|IH~GuCB=e;@&jT8$Z~5N583V71vwACI?^1l+2kI1#>dydehI)Qyy6lEyl{x5k3K#T!l(+=Y#nIm7$z04NjK<4>izu#Sz{_SkTmiv2{HIb1=KT1)a|=;oH-|E{pf~m;uNj%*Xe`Nj946YTdgjrOM{cXX)X*JsknN%Zmz205`=psk#MwD&)7ainI_as)GlHsa!5A^1pc3tYQ4csQ(K9TKsN`sYRz(lj&$OeOF4Xl(AE)=6TW=xml4kQ7qCMb*%~v?IOo;GF|dqk9I~{EGnh|O1)~pWh=kd(KO^yDyV1f8HuyJQHPSs@_tCBy-jtTxIM;J7%kDYh?s34WPrX9@tSpLIj%P@vl8t5I9h(e_)yJG(_PZyg$)jdM_ho@s86UVxzV32pe9<XZ1o~i$5n7G&_pyjRdgnf`WEQL>5^w4klxZ{fhx#?3f$((u?-EtM|i5|rWII9=lS}XbRLwIy^+IJ%lcRh^xjTKeEsvEGqqR<M=p(`PWpyaRM#yn`b?T@{J{iERGRD(5Rq%kb;2k_qbw@%o4jTxjEppPf;B4DkbS1#M9?U#uV1_JDVxeSKdUc#%FS7K5;q9y+8&+GmUO@IcDyX`M4nd3Mb24^g}V)%#2RT7T^f!@HUW0bE|f7oR@d`VVUi}p+r`)iJy(QF+498t4(}^5fSrUtz91|RY>JJO4yfFF?d(GLrQPXXw6q_Y!20T@A+!H_lXmN@UZt0#6=eavVLFgMLSbbOVf5L|Uhtn^BVgbzbsJWYL>xJ@(ujdB_ZTX0H`+45Ds$ReS!~e)W!G|dF`h%<E&5NbBy_gPOO#e3idrEEcVHpb`};UbiI9g=`;r9e4~}?3elX)b=j>YoTRxx%7-X$$P!_bWldR$3Eb{nZL5UK)o{?Wht~!ILIB&?S)N%O!@LX?uBT9}#-@OMw-7Dum89?Pwh+uAmIqh=h-BLDuP|BDeOt+};3rh38G|S@f=}|TIi|-sM85_N+n4xPL(s|Z8WH;U_*Clp5Wx)qp)m4-GPy&_`j8~+Ee#8Y7euy$c@m@qgqkB)9cPKTd(x&R!$|)s}9(e9U$GJL`B}a}Den0LSO3OtFmjj-GOvilJJK%x9o9;ml>zkT(Bjw6f?STJjN~8wjuRK;(RjBQ;6g9h<=koCkvbBvP*y@QPqC%N~-L7{@Ik9gH?<aCH`C~%(YYqHogshrIA^huL5QJBb#RcR1ZgF;jSpDszzh)PcH-HVEx5+aCClwZouyYbpb>df)#Ay?d+2NO!0q<Y=&mE)@57&;ls<PzL^%TfHv2gF8QJ^e3U8t#(M;j%0+{1POIFRKk8%jmePZeP=v|q?Yvmvk1TJ^?bn~vtl3<7t7p3g03yKS{QT9MJu^V#&B{eHGsYBnCkj9;7+CRVGp76MV3daYHKp9-_h>l3P^#MFNdqgsG)bD-SSpXA+hN>W^wi0Z`8uaBKeA^<2*1z5rFoWFax1J$$0({N#`Mmai)r5Hy`OXH8a1b7_~S%DY3f%vwKDB8BD!P2ORh_WxhExrmFR?}UH?4ATl7Q>$@$;WMA*MNo;7sshly_`w+mt-HR4AV}lABU~~X}2!yr>~u6r`^V*YSCE~`|uwyAgGpHOHGMGbprjrcwCe|q6!N{e}Mmdujs4VRgn%urF-zB?nOhn5|i<$)2RI)Dx__`icJ6j'
MAX_OUTPUT = 1_000_000
IMAGE_RE = re.compile(r'sha256:[a-f0-9]{64}\Z')
SHA_RE = re.compile(r'[a-f0-9]{64}\Z')
VERSION_FORMAT = ('{"clientVersion":{{json .Client.Version}},"clientApi":{{json .Client.APIVersion}},'
                  '"serverVersion":{{json .Server.Version}},"serverApi":{{json .Server.APIVersion}},'
                  '"minimumApi":{{json .Server.MinAPIVersion}}}')
INFO_FORMAT = ('{"driver":{{json .Driver}},"driverStatus":{{json .DriverStatus}},'
               '"serverVersion":{{json .ServerVersion}},"os":{{json .OSType}},'
               '"architecture":{{json .Architecture}},"securityOptions":{{json .SecurityOptions}}}')
IMAGE_FORMAT = ('{"id":{{json .Id}},"os":{{json .Os}},"architecture":{{json .Architecture}},'
                '"variant":{{json (index . "Variant")}},"size":{{json .Size}},'
                '"rootfs":{{json .RootFS}},"config":{{json .Config}}}')
CONTAINER_FORMAT = ('{"id":{{json .Id}},"name":{{json .Name}},"image":{{json .Image}},'
                    '"running":{{json .State.Running}},"paused":{{json .State.Paused}},'
                    '"restarting":{{json .State.Restarting}},"dead":{{json .State.Dead}},'
                    '"status":{{json .State.Status}},"startedAt":{{json .State.StartedAt}},'
                    '"restarts":{{json .RestartCount}},'
                    '"health":{{with index .State "Health"}}{{json .Status}}{{else}}null{{end}}}')
BINDINGS = ('apiImage', 'agentImage', 'apiParentImage', 'agentParentImage', 'apiRecordedLayers',
            'apiSourceCommit', 'apiSourceManifestSha256', 'manifestSha256', 'templateSha256',
            'runtimeFiles', 'entrySha256', 'imageReceiptSha256', 'bindingSha256', 'maintenanceSha256',
            'completeSha256', 'originalUnifiedReceiptSha256', 'priorQuotaReceiptSha256')


class Refused(ValueError):
    pass


def require(ok, code):
    if not ok:
        raise Refused(code)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


def decode(raw):
    require(type(raw) is bytes and 0 < len(raw) <= MAX_OUTPUT, 'AUDIT_JSON_SIZE')
    def unique(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, 'AUDIT_JSON_DUPLICATE')
            result[key] = value
        return result
    def invalid(_):
        raise Refused('AUDIT_JSON_NONFINITE')
    try:
        value = json.loads(raw, object_pairs_hook=unique, parse_constant=invalid)
    except (UnicodeError, json.JSONDecodeError, RecursionError):
        raise Refused('AUDIT_JSON_INVALID') from None
    require(type(value) is dict, 'AUDIT_JSON_OBJECT')
    return value


def command_args(kind, target=None):
    if kind in ('version', 'info'):
        require(target is None, 'AUDIT_COMMAND_SCOPE')
        return [*DOCKER, kind, '--format', VERSION_FORMAT if kind == 'version' else INFO_FORMAT]
    if kind == 'image':
        require(type(target) is str and IMAGE_RE.fullmatch(target), 'AUDIT_COMMAND_SCOPE')
        return [*DOCKER, 'image', 'inspect', '--format', IMAGE_FORMAT, target]
    require(kind == 'container' and target in ('api', 'agent'), 'AUDIT_COMMAND_SCOPE')
    return [*DOCKER, 'container', 'inspect', '--format', CONTAINER_FORMAT, PREFIX + target]


def run_readonly(kind, target=None):
    """Bound stdout while reading, discard stderr, never persist Config or errors."""
    args = command_args(kind, target)
    process = None
    try:
        process = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                   stderr=subprocess.DEVNULL, env=ENV, close_fds=True)
        deadline = time.monotonic() + 20
        pieces = []
        size = 0
        with selectors.DefaultSelector() as selector:
            selector.register(process.stdout, selectors.EVENT_READ)
            while True:
                remaining = deadline - time.monotonic()
                require(remaining > 0, 'AUDIT_COMMAND_TIMEOUT')
                events = selector.select(remaining)
                require(bool(events), 'AUDIT_COMMAND_TIMEOUT')
                chunk = os.read(process.stdout.fileno(), min(65536, MAX_OUTPUT + 1 - size))
                if not chunk:
                    break
                size += len(chunk)
                require(size <= MAX_OUTPUT, 'AUDIT_COMMAND_SIZE')
                pieces.append(chunk)
        require(process.wait(timeout=max(0.01, deadline - time.monotonic())) == 0, 'AUDIT_COMMAND_FAILED')
        require(size > 0, 'AUDIT_COMMAND_SIZE')
        return b''.join(pieces)
    except (OSError, subprocess.TimeoutExpired):
        raise Refused('AUDIT_COMMAND_UNAVAILABLE') from None
    finally:
        if process is not None:
            if process.poll() is None:
                process.kill()
                process.wait()
            if process.stdout is not None:
                process.stdout.close()


def string(value, limit=16384):
    return type(value) is str and len(value) <= limit


def config_projection(config):
    require(type(config) is dict and bool(config), 'AUDIT_CONFIG_SHAPE')
    lists = ('Env', 'Entrypoint', 'Cmd', 'Shell', 'OnBuild')
    texts = ('User', 'WorkingDir', 'StopSignal', 'Hostname', 'Domainname', 'Image', 'MacAddress')
    flags = ('ArgsEscaped', 'AttachStdin', 'AttachStdout', 'AttachStderr', 'Tty', 'OpenStdin', 'StdinOnce', 'NetworkDisabled')
    known = set(lists + texts + flags + ('Labels', 'ExposedPorts', 'Volumes', 'Healthcheck', 'StopTimeout'))
    blocked = []
    if set(config) - known:
        blocked.append('unknown-config-fields')
    for key in lists:
        value = config.get(key)
        require(value is None or (type(value) is list and len(value) <= 512 and all(string(x) for x in value)), 'AUDIT_CONFIG_LIST')
    for key in texts:
        require(config.get(key) is None or string(config[key]), 'AUDIT_CONFIG_TEXT')
    for key in flags:
        require(config.get(key) is None or type(config[key]) is bool, 'AUDIT_CONFIG_FLAG')
    for key in ('Labels', 'ExposedPorts', 'Volumes', 'Healthcheck'):
        require(config.get(key) is None or (type(config[key]) is dict and len(config[key]) <= 2048), 'AUDIT_CONFIG_MAP')
    require(config.get('StopTimeout') is None or (type(config['StopTimeout']) is int and 0 <= config['StopTimeout'] <= 3600), 'AUDIT_CONFIG_TIMEOUT')
    require(all(string(k, 512) and string(v) for k, v in (config.get('Labels') or {}).items()), 'AUDIT_CONFIG_LABELS')
    require(all(type(k) is str and re.fullmatch(r'[0-9]{1,5}/(?:tcp|udp|sctp)', k) and v == {} for k, v in (config.get('ExposedPorts') or {}).items()), 'AUDIT_CONFIG_PORTS')
    names = []
    for item in config.get('Env') or []:
        key, separator, _ = item.partition('=')
        require(separator and re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]*', key), 'AUDIT_CONFIG_ENV')
        names.append(key)
    require(len(names) == len(set(names)), 'AUDIT_CONFIG_ENV_DUPLICATE')
    for key in ('Volumes', 'OnBuild', 'Healthcheck', 'Shell'):
        if config.get(key):
            blocked.append(key.lower())
    for key in ('AttachStdin', 'AttachStdout', 'AttachStderr', 'Tty', 'OpenStdin', 'StdinOnce', 'NetworkDisabled'):
        if config.get(key):
            blocked.append('nondefault-container-config')
    if any(config.get(key) for key in ('Hostname', 'Domainname', 'MacAddress')):
        blocked.append('nondefault-container-config')
    return dict(sha256=digest(canonical(config)), fieldCount=len(config), unknownFieldCount=len(set(config)-known),
                environmentEntries=len(config.get('Env') or []), entrypointArguments=len(config.get('Entrypoint') or []),
                commandArguments=len(config.get('Cmd') or []), labels=len(config.get('Labels') or {}),
                userIsRuntimeUser=config.get('User') == '1000:1000', workingDirectoryIsApp=config.get('WorkingDir') == '/app',
                argsEscapedPresent='ArgsEscaped' in config, argsEscaped=config.get('ArgsEscaped'),
                supportedForBoundedArchive=not blocked, blockedFeatures=sorted(set(blocked)))


def project_image(raw, expected):
    value = decode(raw)
    require(set(value) == {'id', 'os', 'architecture', 'variant', 'size', 'rootfs', 'config'} and value['id'] == expected, 'AUDIT_IMAGE_BINDING')
    require(value['os'] == 'linux' and value['architecture'] == 'amd64' and value['variant'] in (None, ''), 'AUDIT_IMAGE_PLATFORM')
    require(type(value['size']) is int and 0 <= value['size'] <= 1 << 40, 'AUDIT_IMAGE_SIZE')
    rootfs = value['rootfs']
    require(type(rootfs) is dict and set(rootfs) == {'Type', 'Layers'} and rootfs['Type'] == 'layers'
            and type(rootfs['Layers']) is list and 0 < len(rootfs['Layers']) <= 512
            and all(type(x) is str and IMAGE_RE.fullmatch(x) for x in rootfs['Layers']), 'AUDIT_ROOTFS')
    public = dict(image=expected, platform='linux/amd64', imageSizeBytes=value['size'], layers=len(rootfs['Layers']),
                  rootfsSha256=digest(canonical(rootfs)), config=config_projection(value['config']))
    return public, rootfs['Layers']


def project_container(raw, role, expected):
    value = decode(raw)
    require(set(value) == {'id', 'name', 'image', 'running', 'paused', 'restarting', 'dead', 'status', 'startedAt', 'restarts', 'health'}, 'AUDIT_CONTAINER_FIELDS')
    require(type(value['id']) is str and SHA_RE.fullmatch(value['id']) and value['name'] == '/' + PREFIX + role
            and value['image'] == expected, 'AUDIT_LIVE_IMAGE_BINDING')
    require(value['running'] is True and value['paused'] is False and value['restarting'] is False and value['dead'] is False
            and value['status'] == 'running' and value['health'] in (None, 'none', 'healthy'), 'AUDIT_CONTAINER_STATE')
    require(type(value['restarts']) is int and value['restarts'] >= 0
            and type(value['startedAt']) is str and re.fullmatch(r'[0-9]{4}-[0-9T:.+-]{15,50}Z', value['startedAt']), 'AUDIT_CONTAINER_STATE')
    return value


def project_engine(version_raw, info_raw):
    version, info = decode(version_raw), decode(info_raw)
    require(set(version) == {'clientVersion', 'clientApi', 'serverVersion', 'serverApi', 'minimumApi'}, 'AUDIT_VERSION_FIELDS')
    for key, value in version.items():
        pattern = r'[0-9]{1,3}\.[0-9]{1,3}(?:\.[0-9]{1,3})?(?:[-+][A-Za-z0-9._-]{1,50})?'
        require(type(value) is str and re.fullmatch(pattern, value), 'AUDIT_VERSION_SHAPE')
    require(set(info) == {'driver', 'driverStatus', 'serverVersion', 'os', 'architecture', 'securityOptions'}, 'AUDIT_ENGINE_FIELDS')
    require(info['serverVersion'] == version['serverVersion'] and info['os'] == 'linux'
            and info['architecture'] in ('x86_64', 'amd64'), 'AUDIT_ENGINE_PLATFORM')
    require(type(info['driver']) is str and re.fullmatch(r'[a-zA-Z0-9_.-]{1,60}', info['driver']), 'AUDIT_DRIVER')
    pairs = info['driverStatus'] or []
    require(type(pairs) is list and len(pairs) <= 64 and all(type(x) is list and len(x) == 2 and all(string(y, 512) for y in x) for x in pairs), 'AUDIT_DRIVER_STATUS')
    require(len({x[0] for x in pairs}) == len(pairs), 'AUDIT_DRIVER_STATUS_DUPLICATE')
    status = dict(pairs)
    options = info['securityOptions'] or []
    require(type(options) is list and len(options) <= 32 and all(string(x, 512) for x in options), 'AUDIT_SECURITY_OPTIONS')
    rootless = any(x == 'name=rootless' or x.startswith('name=rootless,') for x in options)
    userns = any(x == 'name=userns' or x.startswith('name=userns,') for x in options)
    mode = 'containerd-snapshotter' if info['driver'] == 'overlayfs' and status.get('driver-type') == 'io.containerd.snapshotter.v1' else 'classic-overlay2' if info['driver'] == 'overlay2' and 'driver-type' not in status else 'unsupported'
    return dict(**version, storageDriver=info['driver'], imageStore=mode, driverStatusSha256=digest(canonical(pairs)),
                driverStatusFields=len(pairs), rootless=rootless, userNamespaceRemap=userns,
                storageMetadataSupported=mode != 'unsupported' and not rootless and not userns,
                archiveFormatVerified=False)


def parse_memory(raw):
    require(type(raw) is bytes and 0 < len(raw) <= 65536, 'AUDIT_MEMORY_SIZE')
    values = {}
    for line in raw.splitlines():
        if line.split(b':', 1)[0] not in (b'MemTotal', b'MemAvailable'):
            continue
        match = re.fullmatch(rb'(MemTotal|MemAvailable):\s+([0-9]{1,18}) kB', line)
        require(match and match[1] not in values, 'AUDIT_MEMORY_FORMAT')
        values[match[1]] = int(match[2]) * 1024
    require(set(values) == {b'MemTotal', b'MemAvailable'} and 0 <= values[b'MemAvailable'] <= values[b'MemTotal'] < 1 << 60 and values[b'MemTotal'] > 0, 'AUDIT_MEMORY_FIELDS')
    return dict(totalBytes=values[b'MemTotal'], availableBytes=values[b'MemAvailable'])


def read_resources():
    fd = os.open('/proc/meminfo', os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        require(stat.S_ISREG(os.fstat(fd).st_mode), 'AUDIT_MEMORY_FILE')
        with os.fdopen(fd, 'rb', closefd=False) as stream:
            memory = parse_memory(stream.read(65537))
    finally:
        os.close(fd)
    disk = os.statvfs('/var/lib')
    total, available = disk.f_frsize * disk.f_blocks, disk.f_frsize * disk.f_bavail
    require(0 <= available <= total < 1 << 60 and total > 0, 'AUDIT_DISK_VALUES')
    return dict(memory=memory, archiveFilesystem=dict(path='/var/lib', totalBytes=total, availableBytes=available),
                archivePeakCapacityVerified=False, imageSizeIsNotPeakWorkspaceEstimate=True)


def authenticated(authenticate):
    try:
        value = authenticate()
    except Exception:
        raise Refused('AUDIT_BASELINE_AUTHENTICATION_FAILED') from None
    require(type(value) is dict and value.get('format') == 'ido-launch0149-host-baseline-v1'
            and value.get('status') == 'host-baseline-authenticated' and value.get('baselineAuthenticated') is True
            and value.get('fullRuntimeTreeVerified') is True and value.get('runtimeFiles') == 110, 'AUDIT_BASELINE_REQUIRED')
    require(all(k in value for k in BINDINGS), 'AUDIT_BASELINE_BINDINGS')
    for key in ('apiImage', 'agentImage', 'apiParentImage', 'agentParentImage'):
        require(type(value[key]) is str and IMAGE_RE.fullmatch(value[key]), 'AUDIT_BASELINE_IMAGE')
    for key in BINDINGS:
        if key.endswith('Sha256'):
            require(type(value[key]) is str and SHA_RE.fullmatch(value[key]), 'AUDIT_BASELINE_DIGEST')
    require(type(value['apiRecordedLayers']) is int and 0 < value['apiRecordedLayers'] <= 512
            and type(value['apiSourceCommit']) is str and re.fullmatch(r'[a-f0-9]{40}', value['apiSourceCommit']), 'AUDIT_BASELINE_FIELDS')
    return {key: value[key] for key in BINDINGS}


def parent_relation(current, parent, exact_delta=None):
    require(len(parent) < len(current) and current[:len(parent)] == parent, 'AUDIT_PARENT_LAYERS')
    delta = len(current) - len(parent)
    require(exact_delta is None or delta == exact_delta, 'AUDIT_API_SIBLING_LAYERS')
    return dict(parentLayers=len(parent), currentLayers=len(current), addedLayers=delta, prefixVerified=True)


def audit(authenticate, command=run_readonly, resources=read_resources):
    before = authenticated(authenticate)
    initial = {role: project_container(command('container', role), role, before[role+'Image']) for role in ('api', 'agent')}
    engine = project_engine(command('version'), command('info'))
    images, layers = {}, {}
    for key in ('apiImage', 'apiParentImage', 'agentImage', 'agentParentImage'):
        images[key], layers[key] = project_image(command('image', before[key]), before[key])
    require(len(layers['apiImage']) == before['apiRecordedLayers'], 'AUDIT_RECORDED_API_LAYERS')
    relationships = {role: parent_relation(layers[role+'Image'], layers[role+'ParentImage'], 2 if role == 'api' else None) for role in ('api', 'agent')}
    capacity = resources()
    for role in ('api', 'agent'):
        require(project_container(command('container', role), role, before[role+'Image']) == initial[role], 'AUDIT_CONTAINER_CHANGED')
    require(authenticated(authenticate) == before, 'AUDIT_BASELINE_CHANGED')
    blockers = []
    if not engine['storageMetadataSupported']:
        blockers.append(dict(scope='engine', code='AUDIT_STORAGE_UNSUPPORTED'))
    for key, value in images.items():
        if not value['config']['supportedForBoundedArchive']:
            blockers.append(dict(scope=key, code='AUDIT_CONFIG_UNSUPPORTED'))
    for role in ('api', 'agent'):
        if not images[role+'Image']['config']['userIsRuntimeUser'] or not images[role+'Image']['config']['workingDirectoryIsApp']:
            blockers.append(dict(scope=role, code='AUDIT_RUNTIME_CONFIG_UNEXPECTED'))
    return dict(format='ido-launch0149-host-image-audit-v1', status='host-image-metadata-observed' if not blockers else 'host-image-metadata-refused',
                observedAt=datetime.datetime.now(datetime.timezone.utc).isoformat(), baselineAuthenticated=True,
                fullRuntimeTreeVerified=True, liveImagesVerified=False, liveImageBindingsVerified=True, imageMetadataVerified=True,
                evidenceScope='authenticated-host-image-metadata-snapshot', imageContentsVerified=False,
                snapshotRechecked=True, continuouslyProtected=False, baselineBindings=before,
                engine=engine, images=images, parentRelationships=relationships, resources=capacity,
                metadataSupported=not blockers, blockers=blockers, apiSiblingTargetLayers=before['apiRecordedLayers'],
                appendToCurrentAgentImageAllowed=False, agentLowLayerBaseRequired=True,
                archiveTreeVerified=False, dependencyFilesVerified=False, archiveFormatVerified=False,
                containersCreated=0, archivesSaved=0, imagesBuilt=0, servicesChanged=False,
                databaseWrites=0, paidCalls=0, mobileBuilds=0, buildReady=False, deploymentReady=False)


def embedded_authenticator():
    require(len(BASELINE_B85) <= 100000, 'AUDIT_BASELINE_EMBEDDED_SIZE')
    try:
        compressed = base64.b85decode(BASELINE_B85)
        with gzip.GzipFile(fileobj=io.BytesIO(compressed)) as stream:
            raw = stream.read(100001)
    except (ValueError, OSError, EOFError):
        raise Refused('AUDIT_BASELINE_EMBEDDED_INVALID') from None
    require(len(raw) <= 100000 and digest(raw) == BASELINE_SHA, 'AUDIT_BASELINE_EMBEDDED_HASH')
    module = types.ModuleType('authenticated_embedded_host_baseline')
    module.__file__ = '/ido-authenticated-host-image-audit/host-baseline.py'
    exec(compile(raw, module.__file__, 'exec'), module.__dict__)
    return module.authenticate


def main(argv=None):
    try:
        require((sys.argv[1:] if argv is None else argv) == ['inspect'], 'AUDIT_ARGUMENTS')
        require(sys.platform == 'linux' and os.geteuid() == 0 and socket.gethostname().split('.')[0] == HOST, 'AUDIT_WRONG_HOST')
        result = audit(embedded_authenticator())
        print(json.dumps(result, sort_keys=True))
        return 0 if result['metadataSupported'] else 1
    except Exception as error:
        code = str(error) if isinstance(error, Refused) and re.fullmatch(r'AUDIT_[A-Z0-9_]{1,80}', str(error)) else 'AUDIT_UNEXPECTED'
        print(json.dumps(dict(format='ido-launch0149-host-image-audit-v1', status='host-image-audit-refused', code=code,
                              buildReady=False, deploymentReady=False, servicesChanged=False, containersCreated=0,
                              archivesSaved=0, imagesBuilt=0, databaseWrites=0)))
        return 1


if __name__ == '__main__':
    sys.exit(main())

