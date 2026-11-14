import base64,gzip,hashlib,io,json,os,runpy,socket,sys
fd = output = null = None
def emit_failure(code):
    value = {"format":"ido-launch0149-combined-observation-v1","status":"combined-observation-refused","phase":"wrapper","code":code,"buildReady":False,"deploymentReady":False,"servicesChanged":False,"databaseWrites":0}
    pending = memoryview((json.dumps(value,sort_keys=True)+"\n").encode())
    while pending:
        size = os.write(output if output is not None else 1,pending)
        if size <= 0: raise SystemExit(2)
        pending = pending[size:]
    raise SystemExit(2)
try:
    output = os.dup(1)
    null = os.open('/dev/null',os.O_WRONLY | os.O_CLOEXEC)
    os.dup2(null,1)
    os.dup2(null,2)
    if sys.argv[1:] != ['collect']:
        emit_failure('COMBINED_ARGUMENTS')
    if sys.platform != 'linux' or not hasattr(os,'memfd_create'):
        emit_failure('COMBINED_LINUX_MEMFD_REQUIRED')
    if os.geteuid() != 0 or os.getegid() != 0 or socket.gethostname().split('.')[0] != 'ido-staging-app-01':
        emit_failure('COMBINED_WRONG_HOST')
    import fcntl
    compressed = base64.b64decode(
        'H4sIAAAAAAAC/zybx5asaLpY5/0UtWrSA6SLd9LSIAi8DzzM8N579PLiXK3qnCRkkmTwf27vgPj777/tPO7y7K817vP/OS1jmq/rX+OSVvm6LfFWj8P//mvJ42wcuvuvqYrX/N1d925b/4qX/K81n+L3sHdjiKe1'
        'Grf1v/7+++9/1f00LttfyXs4gf2zl73HbXWf/7NfPvX0z/Z74qqrk3926/GfrWYdh3+2x/WfreU/J1nHtM23/+zd/zlku6d8/de/NIN1Vc7+6//89X//Xfdxmf/7f71byb3l67uFUCQE/4+//r1WMYIT7w/+HSdp'
        'RhdonCAZlkExjZJ4SiRIgRR4DtMYiWZohuA0lBFIltEZkiI4msUYTWBJFqMF9u/3bH8ujPnvS/9zRhFbpc////qCpE9n+F7bm4aBJg18G0T4WOjQa1qs+Wm2AsQjleVcjx9uRUkkeLJSmNAMQMkcf9AgC+Lyh3pw'
        'FvjdskYgeLSiC/yiJx20Xmamu2EbORs+qtROidfYWstZWi+WRhAG+vClwvR6tJU/t29NC2d1mYLpb4JTWj9j0r5nVxQPBkWLVXU2HvKNIzV69fv6tCz0ymdg5N8sR5DuMagUs2aQ3jEX2BxMtGy4cCmvsTOPA4Ku'
        'UjknqCYsUToi9Ewb3pp8tpBgSFL7E4+PSnXLKXGy3tZd0X5Ryc75Dyb4jEQ1l8oR3w/2LdnLvSb7F2K/ypKhj1RPKcj8BIovzY89fjwRG5pIkkrKfLif/PlpHCv90Osjf8xnGFAa0Lid4REPbgfywH/or5lCBtYO'
        'MtMoqQPSSErhsFpuSjueLrbJCzX8qENxzRLxifuUkd4k4xUEZ963dTBzLFWqN6XIkBp+3E6hD23gSa8tz+PhNjRb9mUEUUFbyTKKAFBrgr6GWdhkBVc92VPuv14g/cqdOfcNB3hdOa9d6y78BxJmgl23cDTX6FQi'
        'uH6XSeIB7wFGFTj13cxrw1GL3+7KIXUnXyg8L78a+Tadr6xpchb9fUvkBx/NkhaEN8+d0H/wtUkObGzBdr1RFXDvSj5I4st8COxT8BIWHceDoiAYWGZ9EPIdFxqDg4QArpVrnCyHxYixFfJhnlD8Bv4DDC0DdDrI'
        'FPQnFfy1HzXdBSb1uxZKlKMw/TVk3TG7X+OzOqiFgxSrk2Qatl2G4idlxW30ZPasoPbAbq1tLXURP0nhGLc4jloxfLdv24OR5Ryf37uf31kziJ+MBZc0uQTnx9x8fQcQSPAO2BJoLojIev22VYkWCLKqmJ3PoEtk'
        'WlmYVb5wk+KlFW3562KvQny7Qa4fsmfMutsA+RrZnp3DYVhwOUrM2dXiga6iNy/HxdZFeO+hK1QL5oWv0YMgjrnPcHVKNA/TEyN5zC/tVfzw++huSYEUtucTaOmEkos4x5sapAtx0sla5LXYJBhBaI24Jjmp1gNc'
        'SSgqT6i2DOl1dCY1rM8UmshPrmWckDwiL7bxRC10Z5vhR1u3uw3D6AxE3tk+lNW6NxDo2Ezob+PddHGzDtko6FMfSSCPkwrjmXEtRUr5l2t105hstflADwDbeN5fDjfr3qyzm9K7IsPVJgm2JyS2VOySiTM95wKI'
        'eSLYh8fMfL1xqV04c8qfnkwxcYK3980jmCYBSoR+lQWZ2mRInt0TzGMLy8vIqdxBDee3fMOJmffWyN2vN5KDf+cOfi5vV7LQD/hbv0Ya74QCud4RhoMBsvbCfG+d2c2xuwrfHpIC61WVZJPInrpZyYGZMw0fP4RT'
        'RelQWDOgaM0IGbajL/a2A8Vu6b06AgIc3slZmaH1ssXdDsjAuROMqbpWGwdGYY6cAaQsP8+jUdVvmfhCEm8dvE+a1KzJbglDfUkN3w4DsncJrVdIOCVjDSD9SFI9TBBsm5/Cem6AaH7DwgkLsWAb5GrVnT1Cms3f'
        '9cKza5pCte150beY1QeaOZOklY5lgesbBX3iObxki+5tlfEF6lBOt1XJbegGP7+93Fc9Q26Tx5IjEs8zOpAbN6ZIYVUEkxWBtk+9q6HRum/tJ7V/rNoW1vPw85JN4l1RtzDD+uQ7eVRpXnVYdCO69BdlZ2OF9F1O'
        'x++3h0IlXQDHwqzYXDUYidfCe/JQIzpkmD2m9OvBIIbYtVzM6WB2B7xZU3NWb8TLhkLjxI97TlISOruIXPZux0syueoovH0DerLVAgQBC5ra5RALwUBlpSIeMtUY2WVUvcww+cLTUe0BHLpzYG5bv1yiGDC4uT94'
        'ZIDpigBUQaZla5IpcViu4xWsIMbohozW+fHbQihC4ZdgNiKHLOjptr0HzTRFJT3tE1aLteiDXIkFHFwJnV7kZDvnWORXd2jEI+w0YlOmjQXZDjp6fPxBzcG1UN+GYLlH1ju9EyVfB29KZHfaOK4iBdvxxcqrC/Ry'
        '1GyRMPleLtthM2nhKd3rzC6qf0uSPd1WKKv+a5zExFWdN1g7+oCkk+BlsDSmkhhfHMOIfOs/bcg/Bh+pCECwgzZoMUUHjMAR97ucB0aVOOGQS+ITlHkbm5ZYQCKbxvTDV4PZCwQiekRFZ5N4gt4uHz/W8ky0tbcn'
        'BOvPDbtNMuFB8apuHCAY85x23laE6D6QRpolBHeE/ByL16/6dkNUXT/LuluWveOmG6JzIBFY9yRqcpTwlM6hhOMa/8loSL5muihUVKR41UDaxKAMcHEYJHvTJZaeGEPeUfrYOuyw0j1kGx2yXb2y4r6qayJpoV/R'
        'vgXWdO1CrhAvUOGd2dDMk/O0Af+ZR2QoqQlAtY/68/l41VBzVndKe4s0bTyB7ZLBFSO3WbMeQXisrWnXhhXcOA9Lcpj9UlSNwIc8WnBIjTydMCqBxkE/i28moWMvBWIXp1KthySU7dY9pKBMAYrTNcRud9OQ9e32'
        'cbqVn4lvbhldZzhn50qJD0chnSIP9si3KuRf3EKT+xCY8+dEAoAyh73lLJmZyNuo7LEgd6SzDHnDr/VZy2l7tD68b2/lEaqgrS6dlaB/cmDiVLZmFDAR3n5lQ8BUVaoZpXK/XmBn32GhjikCmTEC/yjB5Yi3eZCJ'
        'tLGRgkywvvfV7luHdwaJ74XJ84Pe4D8TJ33T1j38HboaHeZ8Qp5+LE5iUIsem4QqbwNGrZH1sphm3qFNHsrosUVulN9M47L7FJ4yOBpdz7er+U7L8xvwnPyGOxXQIwK57BEzQx+Ploe2mLqTtZqkdH0j9jf9uhv9'
        'fcdZozzuqBp7rCdIePDKiOT179n5wUwk64WLRNslvH/n8U4XYvQNiUPWNLP+7DmM4T3Di2GYEY7oF6zVHf3uh/OByirfz1+tp7658nG31YFpZFgo1MeCEDt7WF3aGoTfeVJiX//cEj5ffQUDrO/GJQju06vLGD3U'
        '4+URwPL4PMOcalfvP8p+XoAhtbwQJBwtNHQgQEOhYfoBkIPhJHclBBSCzYnTAN4k1GZOzVi4rdsEX4I3ddRiYmSlz1mhQDXuEk5PV1LAvYtf4SOcADErCgFr0TaWzdFkhC/tDok1jJAsdZxaO6Ya0Fj6CSw6JFpk'
        'XYFztCT8JfpAxuqlpbAcT2scwgB/hZWiz7wcG6bDn00vVnvK4QerV3Oj6R2YJV/L2YwiFRbGcakmJi07fgruiukxxCgCqm/DwVwZDOPY/kklyqfn4IhJV2jikeJw4Hk7jga/DbTzyaryu9JT/zlqkkDllcgxf9r4'
        '+SI3jSKEPnGXzqEjuB/YmMVNU1o4NS2utvP2wwFNv2ZtHO8tOproa8aQDXxaBfq97aid17QOTbuMZrXOvpDQDXAz6CsV2DKpozq6dW/n/fGTlxnLljhz2MojNj4E967suCJufQvy1fmGEdZQLJDfMbidEV1WeRTF'
        'RFTdwZFUQBHkjTK7cJNV3dNs030uHfmhbl+09Fd7ez02dFIHZ2/R+wiSzB22DW4KEWqPD9ADurUakW+sBAxf6hK8PjiT7WOIcKYPRkxk69V1XeXFwabyae5kH/fqnUrL890wq+sU2CGsrx5LsqhM21bxm9437oPU'
        'GFlvbalWMkdn/k3taD0y1lJ5klc8oHRTQ7cL9WH8tpCy1cpJdNn97YbdkIkgXMY6IF3XcSH5y59OzTh1q9fJm+yT+l5OQHe8cRsXXHnb4My4ztBZ0Smyz4Jxy0tN8WqjVvqLOZ0YNm4eXlwTGxiUzj+DQm92B507'
        'i+lARAmBfuD4YtFHY33BvjB8CTD3Qxd3fm/iTWtK9xZb7kJoIriO2ZM6lHzW4IJUITDq044l1ZfvHgO/MqAErSbMdq8C28RsuVbh575rUR7XwPPb/CkxCm1MDHty1+6OnSUnzYRz9odjmivzvw/76YUyA1wMP+oP'
        'YPnRQsWOz86+/UXB3UJIi2C2oYrLLQrRte+OiCte2JxvWjtR0pmADdNsH9nJ9HSXbzSfh7eEJbcwgn4b/Lfns/kxjSU3SHCufX/wkN9CH9blE165iD1/TYgmrbmjvEPnslygcOxEnybB1ixDl0RrA6dRUQv712V8'
        'VNX0EQos8wwn0lBAf61XVr4Wf2Ns0/ln0EBG0w68CxiQkXX16fgoS8nbE68RoLtO4vaI1q7hsP5QskJ5XsEh/La3NSP8yEX2IMEaMaJ+Fq3qetPAVmsCTzMm/dFWTgyPIbjnvj9T7dQ+X8MoX6RSM+fZqlLMLgjk'
        'm0+3sEYGO15waGii29ptKXrA1lTIXps+ZRKOmnugar3YPKSfBLo/pUp5SF22MasoX566IHc77r8Rc9dXFXgiML/68MDREsFouVYZC/fsGCD6SPbphtH6XWnTigvY00jdW9U/NrO/VyId3MDV3jg+0LjCIchdXFUK'
        'HkaebfgubTFTRDnkmnOLWcEJERn5e4Jv1X4kz62s0EfMmh1A9eolu6lzKn8gXMd1oemyiBwcbKjByIeOldvy4wm+ux5bJwrzvbW3HFnoNW+FjYYDzrRUu5BE79pGWrh+rBaxT9ww1SnRFyYrWU6Yj07QJyeNZE/J'
        'kDJGgMXR1aho5HpC6V/2SYbF9wkufL3z5q4aZ77ewOr24HSEAYwPmoiehXQ98Yznb8Pp151QItTRd3ZF24gjo/PTEfhLcvuzp9EuLxXfyvix+TAqpxqSC2SgRIJx6VDaHL5OGekTxPAaG1yAbNk76+OIdfDPQTta'
        'P8mce9PCisTFKdqUHw/vRIgfm+AnbQRVS0hfVKq1Ei2Y52jObd8z7J0ayvU1X/+yQmeH7g0KUt0HqeYtu5iGQLHpFIoC6gyID056JLZJ5dmbptezzqzT1jT+0b34Mo8oLWiRbTpVmPdSPw4+0z76Tp11vmg2SXU4'
        '3kbbrH6/6eYvUzQQ/AjtuNBiwWBTLyPC8pQmOdemahMfbUJuWbTCEFkIsEypRcotCJs2JHH1243rRS6q9o3KRY/1t3vKFYIkUKu3JDt1VWol0fguFUm5JSwkHwWuLlJhatlPUsKX7fEZZFyd0bVEREGgpLukr9o2'
        'x14UUE6Mgnke2hLnyUKLeBkg1FF1qhbaJrUXcjxZajycTbl7LVkzPcUaLqNnVV5d/AQfnnxP+wlWFlZQMG2itu3rp2BMaL2LmgayeWnDwqIzb6XT1+WUcr4VLtEtThn6jRRu0lX+jNZ9leMGrbb2hnF4vkFoiNaF'
        'lYd0vgzqRfpVDpFukNU6F4da1ChnT5K7bpYXiPQdVl/GEWVn+spPegNOJaiRC4iJkESZI4cyWcCPbhSfXTvlty9Ii/p0SI5/VYbcv1FF7ckFfgZ1iB7h0io/k2glq61V2wlns7GHYgCBFroL/YyDD7gjRx9tPkw5'
        'BGC9D+B0siQNPTV5mvsSb0G8A3tJJK2YvwuECB976YsfBlGTWF1/zqqdiMYLrwkZugiHyDsJfKdRENJs14gZnGossjZL5xR8tpLLvww07MhQe+ZK9R/WEHcK2RVZrJKXnuPYK7bsSLMimPSh19sdaTJjg0SS8pSE'
        'Qo1CDhRQ6X5fxEua7MziHYZUsV8ENwCr5pgH2Zffa6JaCapWzQKJa45Wd/LRwKG7jBylhRiS0qdALhrs24DNEA9SAcb6XIljDSY9Zmdmz+oRR7f02BMNfx92WniDDc8XjPibjqSBME11M7S63xnNKxHmon9iJKuZ'
        'QDxWTkdJbOGlK6w2f55j4QEocMil/nZOipWqXNuDocKBQg1pMPj5c7ELO/ybE7DrR7JOpnLiEQOqyHXqM9FP6fiiLnKMYeNNMt61A8H0wm4J4mTiQOYqXt4FnovQqMH1/Murxpvddft52J0fv94spyLLmxGoQOuQ'
        'VF4sJW+q6kdjylaCLC+iaL7HADCACBQw4PoijdeWw+q+5ledKl6dUtf4FCqQDElP8BkUTmcvLXaOvkykVUpG/xThNxorHdxK/1NEHS/eJnzfFmur5rj+TvJzMG7iPMMtucSa/4xcISkpyyPaz4wIpdNsZpYbZevr'
        '6p8AYIza88Ph+/VX27qi2PGy11a415eXbXQcLhAG8abIa14lwN3JG+b34AOTUV7PjpQogLUS4gebqPIkUNWgsogKeGudce3xVr/xejCPfXRVrjpDmkMBPPRyic5/FsEvEaCswJcpAsayulmDgifHRW1v9SDt8h8x'
        'p1MvG8q4MvJXdcCsh85bFhBlsWenWc26tlCzejr02nhHj8VwRclBim6H5AkLPd9o/g4127iqzoVtC1H8JnDA2H48yHxWwNuBTCa5nJPWcVND21HkbvQQWu6MfTkOWLkQe8QQCh2Cvv2ePNPJeCQoD1xllZWG1eIg'
        'kEcQhOIIpjqEXi27DNShMi5AsPu85iFcoqkcFm72CqOlPANxHHXzRTbM6jbD1zkX1h1fb43qpC71tU7ICelf/rRO/tNs6UTO050k3nJ3yDeseHP7ml6DkkhhP3yLXHk2HtVL5bG0iH4Vr+DAyLB8MXvGkld5fjk1'
        'bLEO2OQz9oyIRQicQ1bJCr41b/Bb9l51P8ZKewXQSDgMvbxlMtjguuoLrik+MpKBgwjP8T30ffyMacRq4LRcrIbup9tWoCbBCg6zy6Nb6xAlP/McPZU6jEgK1K9EXKKyXW3SUvU3TqT8ExQu5up8a26lyktyeIrU'
        'nn2uXZaQfjYtDMJD+ENrud+HdC6n8wgEdgstombslf5deNikfqsxvGUe0nS2lT+oeal7DfgXSNf3z+nWv1wTbkUu7St1z5Qwuz52z6/55o8NFlFr0iz06/o/MvTdH7b1ZOAnipmxzahNMdpGNEI0+DymslIdqkzi'
        '76gF+sG/Zrk9XiYzM92vib2FW292EbPWA4owmeaQhQ+w6cnHDyKUA3ZfVshwTwROtNVwWt0dCZ3oWCXhRMdXAz5c2OOH3gLQtpOzlg/ng1vpOY0HfiP0T8izQaaseImg1wejM1UMzeDIJ+9W6/kpiTYbUJ5gP2Ny'
        'w3WjVLwMSTpyIU4Kf1BOIR10KKTOK7kEdLD2+Fsr4BTv6q1ikpZntkS7pxT2LgcOvRVRyvhwLAHSHm7GNxaHR/ifm4rwHDeLX8jDDctWlJJOhGpkxVXGTTPSc/b6txw4y4ZNIwXtXyb2Wtq82YZP02byuKp5C/sC'
        'FQEGGapV9TlMFv1mdTDx8Ysp/C/p7K5/+kf5uhOrP+VWYTSO+f0gcQzSqzAuKiy0fvUX12aB6MjDNClzjupefklP0fjobCS3M0nV9Kjm11c+af9qOM4ke6rHfBM5Sq85DtSawd2dIQ80B7+/aknI6uOJRX3vlpEX'
        'ijPdyoNO2PZYMvDbHntJIFALfMK49WSU91h22+IZ+pHNzGv52ihKxl6E36E3El3uu3HgORxQlyP5ReQzHCRoKQP8xKd+AnzZB9+Z1hoD1zi+oIUos47FD6fo7gljv6s/iAG/8LUsnvVscSmOa0yp6MHZFIndum15'
        'C8w+mgLloPrrBKqR45/P6mG2UiVRnJO2AoI3AmWjCtj+KLq+Q91ZfStwhDOGmdzymI5BzfVmZMhjc5oIlautC/S4d3PD/9Z305RxsjnbiGS5NY2tZo0LzSjiNyM1vTh4yOIieuvjlKbyr7ZZMXoA7IcUAKBdvSDY'
        'x1k+0O+nriRdpyqd1OTOWSRXF1BWWVad2BMt3ah+fFU9BkBCGjDEH9+8HRgPdXPGgK/nRqIql0d5Aqkzu9lI4MjceycjSWaOa5oMSgr1+oOjaJ2qK0OOvN/srAsOeJi7ykiWl+lxBPIvZIWj5h7jR5Rnda9fWPEv'
        'LBlhH4c7Ps7moMK/TrZfNPOlNJ42shBXkSqM5IOCE3WZe9Pd/twrqRlEbGjadLA+hi44FuP6Ovofpu7+x0N0PHfIKjTMX5b81gPYe24cWEWbglQU463YsPTihafEVlXBU/4m477KzZinm1afQmlD+eqJGDwPywA6'
        'zT5gab7L8fl3dL5WaPPzplFWiXPN6E6evAeko7c7JnveL3uFaKXaj4fa5LJ687MCrWAQZjUaiCm/5oVHV7lmy7dKn4dAvzipH5cfSK/JiwwYpyQ+J5y8mEO7h5iOECjlOTJphqTV6Wlqg8SMY0dYuI7iiL1Eio8q'
        'nlqjzgPq1S8E7p299ChtA8HRjp3wRPglskaPZ8/y3++x7Vk7fjF9uH19Mj5ScRh6EHHWBLuaRlwKXxTc7jAocFXnZeFZZbOb5+PnzBk4SSTCRalAoBu27TcZ87alGSnzgEW8AGacuyj9Hji9LwdkKo/QhFpqqz+K'
        '7ivOezMkezZoz4GsbwDNr+fcVFnTfVNcjO9/CjMnYtSwL/5o9HaZ9gT4sFEbU/2KhhlVBhZv31BgV3cTOuRhCKFx7jbFfBMLFdQFis3ZNByYht/O+CV9ZcyuBSuQhPOm03O3EghysrD1cVQgjXeR2F5jian3ktHs'
        'vjcfrheh0DUCzUwk0AUP35w4e+Z9O56NScSbhmSemewEmFRzcdxKwXHmBPUb5A6WIDgFb26VODFSGOS/zQ8c1jabt1/pPWOmNdOaxTf5Erg1QD+f74SFDYJRNDW9DEqht1Qy7xgFG7hlF0UD32zYPVf/E0Xi/gCK'
        'fdH7VpPw79djb6qqqdsCr/eyq4JZ/VdCmh2RjDPfWfR15Od9HeauOe7GFmT/oGJIJyNnWOjK8sPLjs15tItan/2Tj8qr+pljFHhUHbvJ7YiBlm9f2JxANC/pLO3ttlp7E68hdXfM+yraiDgPcrsZ5matTo5+VV0Y'
        'GqXsdnR5rW0a+U7aTfhzo7jlBVoBbslafQiDovaQXYx/aWGa+GVi+CJEvKgVRPTTAVaP2TxN4QmCdgJnzE6qK0kwMXpHtHa9ZLq95vyfPqBm0Pop4GXt7aSMpOP4LBvJCYuZZCv8Zm76hkKAferVkakVyCMVl3lk'
        'YmenOWWTQie81YJsFvkRORtjXvHcnGmTeydkMlHhzVSK6Gh/UrdTUSnO60TXfOT4AHgzwsDC12se5E7CRoaU9DfADwftJACfYeg+IRsjvLA6CMhGnD1SmlFcyGLsq5ni50MXKI4s7Fkd01Si0W0yNaujtbRi+SQY'
        'yO8KneU9XQo26v6Dt2/SIsAmWDvEoU3vxuT1xuEe8b5rG4GYd/u2IGDJslneFtYVpF4DyJYJZOi7ZPJUfWOrzSrNtciHyLEKiUiF6bMLnKiZFDO/VIxh61IdkNuOcOOoBQRT/LLrTGdvb2MPdmXbRf+ptb1RdhT/'
        'ed+lDqRjqa1kjEy5jStPH/GP37XCDxSJqI+CVfAqPTwMUetuf26LFukJedvMMKQw6rSeC4lqroEy/wzeX3zmn0XnW2DmSYJotpa9kVjNt98mdeVRqI0Q3PbtYFxYSOLBYgajkMeAlKw0IW0xTA5bOeKY4onnfoBO'
        'zK5bvVFiY5aoobrnIEVADC9dG/wdYZPdG36O+4Xp4sZ1m0PRxv0uqFakdj0isZgfJMINxl9RBtIQrJ0suYIBFvVH69xwalinv1PgLK45tmLpNVgvbKkORpNILfQoUNwDJr+lyI7DV2oc/bp1TmloZbBh6SBBhYL1'
        'Sa7iE3PPCXgI1c5UV2Cz9EN8MhyCKjVHX0z7AU9z3EP6+NGd2UoQPpjsZcPlSALrMU5W7s42ZHC0WHu4QCMddUyLYp8tPBUomIGXN6BpaWEAn/SjikRdybPug0hRcKKGAonwA/u1mChf5Nsdvb2U4JgPFh1oAUkA'
        'HoH5o1ehgm0QdAdXmnx/REZDPeIdwz2WaN5c2V6YZq1jkWPBkbNMDm5YYQoD3JNVpwNj3l4zpjXwnpsT1XK9mmX+0Xrn357fIp3Izb2YIj2kmeuKzKtBn+ezcuPMsDI3QrqEEEkMUM6Knm/or8xKzKi27nnq+M52'
        'viOhHYe1eLnZ1tj9YYCkW+wiBbl1I1xo7UqtR9Yd2XUhI7OnkZM06raLA7dCv9Utaz4RdaealJN8evlzoVbl19ERBgKQrQ7W2iwoQcnelOoQIHtI4IeQqxP6haCOiCjCPdBre2G52bCuQvdiZnHv7mzwmo0bOtES'
        'hqkkxJkTvN7Zdvfc2TY5bK9KfZgBiJ3OFIShuCD3PI+O2LffnhII14gHwWezzmDBEg+ZaULILW5HjdeNDvqdHlOojhqqzcxvYkEB5OXSZ0YLJX4RViR4AWK1yBiDBDokZuY52BdndeAjvnDBEgFx5ih69M6tKzFg'
        'q/SW2W2tCgUFldOfdEx9OUwG8OhwQ2M1LtVFu0YBSNvMCc1pyQ5PB0PeUSL65I6IWN6DG0q1fvc42KaNThJgRWW/5KSN+WyCofzrzodXo6KfMyyoyFJIP2yrwP6ztVbs3tIX2Uh8oi2knjIXilzZnxQQ9vd3vpvY'
        'TZLbRKHZL6ZQ35mZ4nz9p/EtQv2udZHvDBp5s8Wci1SbRzxKGsYdKPbgLiFavz1HGO5zwQRslEP15VoQNV2xyycyA+HRkTj5oshQO0XOO1gLEIpnIth4MsptKM6f62PvN0smAhktRj1lyG3u70Ve4CzND2JZEQK2'
        't9e9Fdh9muQxh9pwM7ELTqY9vEVByOlgYYHE3dT7Yc0u7q7Eaz+UgjZBktzvx63jGNDnepkC6utw6y2l8xHy9OJ94r62izL2WIShWZtHyMDoEBy0KM/k4Ioa195fg4J6Q63PUMsk5g5uzGVVxmpKr9GOJ6UBNTWe'
        '+Ap88+MVnLekKib5UGI/BZ/PwCk3Jg/NpoQS349TeXgBr2cFJ5ew4HOGd5TsXRRoaffOWJpywgIxPnx0o7xUWII8O0JCAQAPB9Q+TjRS44hNnUml6yDlFbDNnHw+H+s3Kr2S8zVcfGeLiINPOXS5XRHV54pZI8gi'
        'yTw7hJlLecf3wfMFpmisRvyIbelAn+vtxffC3o4lpsbbtUaRqGLvsJkmz2Uh0qqH2Zo+fC+fbmxBYr80oCyXZvJxZaIkJagGJzNtTH/s28ikypcCo/5Kx9iAnvvzfl/49dePPW5T8K1Z56vSmB7iRE1biWZpyIMz'
        'KbggtcJ8TcvDq/lVEqFbbrnWLIG8UfvH4Vd3P6/TIuB8uIWGzotOgpBYaS+x803ZBj6n0SInv6ZZV53iVjGZbAzWulFAf0glG204yGKJs8PlO/FtkqG2XBcJUJNvMUfFqLFlmz+MwFi0ZPaStgSu3cVFgoq+rXGO'
        'Mrk1IuxzlIDfSneHMJbK2MUXO7T17NJY9lPDLRb4Q319w/sT9cLv464fKZUrXsIjxfnVnHSOY5BD0/flTV+8MaCL9Z3nP3gT7JCQKdpdesFBF8bX+eJxOSbTZ5RdgbgENVO3XJ3tEy5970J5sMwI8MzZ+Sem2Gw5'
        'Qd+dwyl+S97VKsMcM5m+TZ+AvRXzZswZd+Q7o8k2U+M2x2tzMXb0jckzzoePyVfz/jAethxYNXviKjLMpxPKYmbG8nRGct6FuiRyJOT7H/tZQjHgeu/IKBhhvp4uwgEysoSQjRyNH+XzaJPHbuEeMcDvhOemBzwc'
        'qAZ940K+kZQrvEGV4zY/vVu/GbNMn2ZGLyKxLJeTLzHJxbroTckrWZnbaCfVLaoX2bavcpRarR8xhexu7Bo6IBbiUckXNPMfRvj+FEya/Nn7dpGOUbC7BKTJNVN8IFds7gD5S83mybnPo5avajV0uF05J03vOM8o'
        'lv+IgkFqx0a9mG7082RR+dvYJkURNm4SbCvx0CC+YJbqfyr3sbQ/N7UOsGhJAvsuHsw88EalEbptU/cEGJiwPox0KQc8hfc9D9gIITXIvFCgweuQovM60oQUqbjLaQG03aRYvchDSuU690+5ctPOgzdcgKCpm1yd'
        'RAGuPvpjlGh5nwLNxCT2TSaHq+bFh75maFqYAetldR52EI3fgv6gPH8CUFukHzc/S29t1BCl6XtrItpM0kxXr30u0yuNd1BOZRAWW+bLUxJlwfUVsNZOTdDU6VtHHQfQP/sMzHy+J/SUDg/u0NtcAxW0nUQ/d0gp'
        '4m1ufw355bq8x1YGgz+52H7Hz6VXIdWx0O+BhVb6TolIJpfe/IRYWMkVBuhFSBzxl/Zb609gEFPqR9juX/ll0Bd1P1z13bsQfJ1RJcJMcij+C9ny3Yeb0JspucqdMW3j1zgv1URGqbHMEhQxoHWRdrRaVsV4LkF1'
        'xNRQ3Hpfs0ijxHU+xvT2EqX73T/FAMwiFVGtkJVWT+W5pNGXZcw7pqJQHj86C4ZvoTgG54eclQPjl8TKtXp//7GZ2/xIzUeHEsqcQBF8LYMbGS97C/BUPH5AxGWbXOLSXt/n+q9mZaZuzwOiGLMQywg4kH68mYG3'
        'Tp60QVpXHKDOJLT0sU+UqI8Tfj4BUV+SVUZlupoZjdjIVzVYolhAF6DKWP61LHYUVbh0rDltQF7Bck+FU3oAxgvqwUW+hvSEHALlzh1/F79PSjAlC8WvBrhXMNaaVSBipoJBYH/9PKzQ7oHWvlBcuiGZ38XvFKci'
        'kieg+PVI4T24j69m6WcRo6IjJaTCnryNW2WzjQ5mZGYLNlZV0AevPcxbijxnMCYRjWbdUKezRlT8T4gHsBGgjIqY9LEGGtDX6M2pBOF/bDrIPVKTlCpNmw+i/3oml/hFVu4tW8ghDO6pzRJw4YOU+lCPLapnnPHB'
        'V2W+v3afi2gpYVh1I+INYyl67hNtsXswZgrFjyre42uPWJ3jNbzJyRHoCTRZSHflzDTtvVD4m1Lo3xZvv+bIHLlH2GHyY805wxWV2xM4LTZI0bRw/E5L3jYPU9Vxi3zKCArKeAwx3tdSue2txuy7D28u95cPJoyh'
        'Ru1YinYIRwDR0MDcJ5YN6ppSPOW+9k+Oz9ZXVjr1MjgjmlNlYDpLMdwgAqDALXS2+yzc/TtBz6mTX/AR+V8GCMmcY9nQxUGvIvtVgoIm1tQ+6SKKyusuQK2PlnOT9KNFfdsUUBWKLZFMwMxZtPEvUaKSojefMfDO'
        'jwBEU0xwsHrOsWJPHNohFmnlIvUBSo/01tOxUYffXstbcOLYWEAAMGEubgLxP73wIdStq4kXl78c4q/aINZQ0M/wAPNBbOKHGcBf0IKlwvX3yhgu80e692Fl7JweZHDC8Nt+4dJzTCF/2OXU+xtu9jxlQcYCKvDy'
        'gJtbueWSWS8u0M5nN5TDD0rqcj6+gC3/FswAt6TwDgGk7qWf1D518E0FUVApuKzS4shY4sAkk05XcW52zifxj+5aAWD58mJ+qhmuF5gE8lI9fwrkECn0oYVpSm1qlF/5t3tUPK+FXbwrNEYeaEkZwimAcPMhafIi'
        'zsC2qMzcPlPeHTG716Ofxs3qY7kwzUiGfAMWaDMOSCjJgvoxj5xVrKJPqYgSxeypZIufkLFdQwSAAW10xyVSDEIPazs/nwwBK6b88ZXn9aDlPYk2pZta9l/jbawhRoIwA30KUE11qFROKsujD1u07IIRHba6hzbv'
        'N1H/Ftr157XlUYL5we6UfwJMERp0hZI9y3WBVzGbnGvSYmhzuKmI0lkDeAvr965Zp1PM9fOAkjIB8g19gYGoQFl3B/i9Md/AMb+E138+9Zkj+aU7LKNSKG+Q2wd8M6io0NdgHvYzgtbnUP88Gkp+IW0Gtuz8GrPc'
        'eSY7S6jyG5Qs9JMivgGIbo3Nwml6ud9TIZL5KQ6qNdiaeAWPqkz/BPjnKHj1YwjtRyWPfLr0DNnFiKKNGpopB3JjU82u3vPconEJaecKBhPyz1b//GmszuRnjE+ewYVuBS54LH3q7JkJfOgQpVAv75wMgWHmLJ1q'
        'zI2siDsYvPIVyI6H0hzdn082KzmncfCwZVOcRsmC7oUVAMMjqsvpczzEh4O73BGmIm4Z6CFdTvKBSiMcEs9FlUM/P2idlLnPvC9pzdgHnfmD3pfenAmOUO1RM8Hxc9x5tYIH7y+7ioA01r3N6yri774bupu7znLO'
        'K3DrHqAQRafJIsGT34OeKhxf/RozEzz+TVLZXPzpIAKm0Jhoe0O3rC4L7sD8FkOCfZgkOATw+1YSmphZKb4REi5ZvfOLioOIpZd0lMz4InlEdF3l9XEr1FiRZDA/nsBN6YFVbXOlFhgbZ2VBPY0F0FIje7nsdwfq'
        'MV/mQWPVxS9BD20AowTp4r32LFL7n0cjHccM0dsft+JFNeOnoEBpi55mXNvEU4GkUoVamAuRwo5Cwb8Ck3Hdj5EC21SUPiAH+B668LjxjK7XL7R4We6u6RuNVuXnDk6EN4zx5cD+eWQqBEnPN+QMID6yqdDm2RoT'
        'oRn3L2j5CruBwbCXj9L4s9nr340NGBQNKjeAEBsNLjpHbwSEfgn9Wv8FSmsdkAHuudvs82jvgw0YA0zB5y9VEe/cIFZhyo/64DvSpHYuYfl90lqORvW42BgT3aloroIoBoeY0Altx4ruO03XDvbcO17F++StuN+4'
        'zH4g6GA0npht6Cg+B8g8Kv37fbidkCub/nmfmeI7sPvVxTNQ9fkFeeBHWlViVsBHRtJ4etV7mIr8ZWb4hN1xA+bjhcmjTmL8C44oW7xlbTH2a4BTDyxbsGLd0q4eqcMaWhVLFsGwRXU4bGxSEBYnSv2cJH3X7YEA'
        'gDLao2jLD7ANF40w6DcoDArAkeGkexz75PvRoiORL9dq4nNSrohIGBm2q6OIpW1dNKsHAztEbet+GPv36ChlgZGCJgo/0IGKJbprXmd60r5TDmDAq7X+qL+Xsom7voFwY8oA8UDFBGxhoD/cfmnDb4omLn017yAm'
        'HPyBIpkNmLLkByFfrsmqYQI+iIOfFbD4Rit2CLA9z56ehGbaBNyMX0U3V3I3gw1zeFzOJuL2nblQ1rdk9ilzCx+KirQ7d0K/pmlmUUgmlAwqmQUAWEXcPRmtH9Tn8jnUcxS6GhxHWj2Za8Jv8/ZIRoYO+NfwdIUv'
        '0gJxnNhm4HyAcRCS4Cp/p6ajmvSvo5vNTADgrabvHhJp8lNCRB3HfGqcj6TxGQZEfDv3+dXovT8vkgtflnomfb2B5N3KeKy+AzPnJlBtnBHiz5god5xEt7FEz8giZlnowMCnsEsQyfuFTxsAHT1TTxl5GekXvaAP'
        'alKMLP76lq1YdhhfvGIQC/maDWd3LiHnbIZzkdZFw95U9DDWQn8+oDPS7IyRHvEFHhmfXgsSpgHeWBklXplOPJjm1YfpxKzom/gzkac0gjCJUEd1wFdq1ziPf2FqB8t4CYofDH1LH8EepC5FRha/uqJVkDqyYbiI'
        'TZeKUSk2FPtj1BgQO4H7EineeCPJ3DZIztwNaqkOrGlGSwBsU1SUe+YDy/X1O4sVXI9P0qNpRXF77H0IHulOPifnKcHoy4HXbd78FvuibHo2as5hQNOcVy4JTl6OE5P9MjElAfZw/Nws+CdBCz+F01mOCDzf0l3g'
        'BGgf7ZNywttnBF3T87aVOtSjs/XFDM+BEkhCVFIPOCcNR4xq3biViCDqUO5gMpCFnYfv4cB2myPBbW4yl2QLeX++uyPxLpCmgwkGupk8Nmju3f6ASBQ2PadTNurEb52cfUeHDqzRq9s+m8+pis2Pwr5TOG1ujeub'
        '+SeHFNkqjSP/rOVMJ6Zw5709HD2zlD1fRSa72eDHTBvv5zVZ8k5RD2l8xqBg5qi5oNUyMjUaE8TF9db8MP34DMyfLUrjHiPTzXVNq/0dYCIqlnqRhToGWmhRWHJUOX/Ri44mQM9v5xhlwD0U5/XqUmcp0M0Fuv3F'
        'PWklJ/u2GODwuzMHDs8aS1e5eOF4jB4KXu8M6L2gu+I1j1uAg5tkzcE/qK+xZD/+/OU9/lT3Rjjh2inMFdLIaFOR771O6nOz1EskSn9PUAJPV1uQpDlS4xV7XIKJpTt2YTw8b0G8GQ+MLUc7s/PnOLATWGqW2xbX'
        'WmzuKI/Z8DZ+DtSnn2/EKdVPS5qUNZrn+k3onX1no2PXr9GFTc+gFVlaDkzGgRptwui3v7vfg6t9cxAs+xZIhHybolD5oNmIMUoB4svy+SQ+Vf76fBr7y60IsUTSWxzrT7IwCybcrNjijpQumZoCc82VqoP1AGe5'
        '60OvHZrCybemC3jfyqEqI9ndEpxl6meJeTpx7p2IVA8eu+NjeD0+BIsQW5M9votKzB4E/9Bz+ORpPVfrTdUX0QM3iYU4e1B4pJAIMG7Uq4x/Hg6VuBc9P6w4uieaMuMou7gfhFwb617uW61v/RRaJ7BpEbCTKh43'
        '2FHUQgq8p3OaMt5/cdxxBZY8SduXqtOpMfvq7j2wlUBM5KJOSjNACT5kTX9/pP59h70cBGQJSJmq8CeGDw7+Q6aBsOCApR/2FSSY4AQ2+uTJ9vmYRUSN+pLA2FtdJV0kWWKUtziBz6/3GJTYXV6djEElNowoAPRM'
        'WZ2xsqDbF/Hs0ll/hJyEXtL2aKiAb2LPW+vpAHHBc0wAymdyj2AuTBaEbsikjbQwjSRpC6gYFwZVo9dathWUUCR6RiP6SK+mh6Sd5IPahUtgFxV4HkIy6hgqKKG6u/dDh+kJm1rXK5l07CI5bTS/J4BGiV/1XTJj'
        'DUIRmlfipIFvLpN/3qanP7yDx0lpEbpbDz7uy/0nGeUp+q2r4UJWSCl4cJqfS4uiq+6jDmvIBshwFI7met/96Ud/6qVY1OUPxXq/AP/I+QBRWUyxFOKo/vPYMQyuechdLM0I44l+ROInOAbkHBDkQYoukrV3i1c+'
        '8uHnzRvbexrELOY721ZT3X7c6yYFdO/kPn9x/MO/QliNw1yeY236AuI9wTOz6xhyTXFTKnqf3UKzGAtm8KnHSt08sffn4z4b4DcFLQtIyREXVWqubn5EKajIiTrYiocY+SsW4hIKKpKqft2AoXRkDUqSS9FLq1F7'
        '+ED1U15Z7lx5xS80FsTI1VZ93VYujTrQRWeFY9AKMHzyzKIDM4LPbVgMoMMAodqIS2NGgPbNgiB+AL0iTjgT48uQYNhGE4r+f719WZOi2Pbve3+KjLgPmXmtKkABoePkAwjKKCiDaN+ODGZQ5knxRH/3u1FzrKzu'
        'c+4/4uZDtgl7r73m9VvLanC0lTcNJwWodTbctcThoE2o6Vwumx2/I/lSm5DRboNU2nm5OCj4ZkR0C4TwRhu5qnTJ0nxSpJS9b0xHOV72frMVUsTm2VIIUEaI9pVXBCVuwmQ4qrWgCTDQg8N4QOzPObKQoGZWBRmJ'
        'xscwcf2y3QQNBCFti0/CGloD1L31ULTTVqNtSrI4MlktVNHEOMHDRgGBRKxNYvq8KPsoRCWSBXUPd7y9DEya0QPqKlXIQTb2lEmUKc9Mg1NwRix0js66rIo5FDtRq22Ada7LQ2cLojeGE3EbY9SPQpBbz4qyB5or'
        'TiSK0sMXTUddMiQ8m6zJdMv1FnzabUlpquiBbe5i3xeaaZEEaqHgaVCC7kaWyVEjpCYyn5RUzqXtpPPLVTfKdpYPHZo55anlwV0iy3a+A8IjK5GpIJDks67niy6lwrGeY14wg1JUzRiCrtLRkYPGKx4jRJXfQhvq'
        'YBX1uptxPRxbK6kkRkwQLxmcDryNQS/wohImCALZKKL5k7gOtKQ4V/v+vCMqrjmNUTuyOdCTei3DYNKM2BajhGRawXCjk6tU506wBFATkyyH8tkypFrW3Ojj0SmutRZvpU7s/Y1Jpn7JpTtbWFumRvaMxtSxUkIe'
        'ezrgvAX6r+JA2GSZH0aigE2PIyMeCQS30afzzYjEpt0En0uwudKUHe+yRhFPQIt/at0OEXZnlKNInURGgp52m4VlwzNmCbwnmktzbZ0E5XKmhZK41HUALSYaDi8WNKgRK5OFOVo6nowpspySG6hnR9AsN6cQP11r'
        'ScjCYqlsCGizXB2QpKSbZHVETG1RTahMTinE2CuzdIKqCxxdYMKi7eXZKo7kdmkoSSj5VZfGkCOqaYVXHX4g9sstHbVV64hy1yVxMbH4utu1UEJi0jHCSGGVTNGF6kNcKS+aZFJKhEuU5FoWdomwgtVcqvcky8W0'
        'dbSpdAeVzCprBPQ46kVaVSdraKG4pxkVQbAS7mkIp0XUocRxTShbood413a0yjjQzYFcNmjORjXKjFctFAdKxFkoMS7HJ3cxCSfWBrF3m24LtSlE6nwJWQ4+Us/MCueqCY8INqPT8TQjNJwi4fNYXULLDjHZ05rC'
        'mFLqG9Jcrq2UXyxUvqAhOecMehrPsQymFIM59Zzg7sID1G07c3EGniaYDTSZsgsHZ7ldp+RWIVsSOaIZGVbDGZfhGlVpdFb7CN0WBseRq3pSeeoKxXVCJragHfGySSeBnlzXVI1poxGsihY+8rqlLe/UOUmaiEUf'
        'I9EcSaOWxKJuDapILxnVcYG0XV2uaZzq0g0JMriJkdt+bUahCNuoape+iodkftyVu2zvL3M1p89kx6WTEqXIasYRPs43dIPwzJ7ha19ezqCTzWDNkmzcQG/DPU+spGwq11YyO/Zqhu+orEczJTG4tVqzR7Lrx9p+'
        'oykRvjCV+QhRSCeDu8VydbYkasI6xsJckapgOOSmFrdIWAXStF4Ga4uD3X2vEWQXKt56pW9CF1UEkJZ1pJOUuGt9TiWyeYFs/LO1XC5lDeqUyZg8Q7mhQ3q5IEwWgxaB0JVtW+kHEcB7eb6Ml1t13XMBdUroJqQV'
        'Cp8I+bSawGNKQXVf7picSU9bSpEgytO2J6r2XIqi7v/6dnefxIHv9m7y8dE+CIKh2IdH+xBTEiUnJAw7pINMUGfiOLjtuU7gwjiGIDA+DlwUxxHSDjAfG3swDCNTxPUdErZtEiH/4dE+OIzbYyjuBScYrc1NVa3G'
        'i3IWHQgMXhONuBQo2DtJPK2LZI3MDwun5pc621qYJxw7HfTm5FlPLCwyssm0gXMt6TtjFJClWOoHTN1plXRIzayIkqSC6nzWk0Qy2zaaNsLihTLXhOVW0s9eTCPjIl7IvmqWaNQ18mY/2/oHaDtfVZBmbe29v1lo'
        'x2akburES1iKYpXRrpv6DHZI+H60WWCLccXGB7M48vXWXnae3h8bGtesvcgm8VZW2kAh8AODRPCiUI24Cc8a3rP+dgFD/GoOyyPSkLb1fD85r9m1gy/2dBuZKmgad5tpyxfYtmuSupuF+/mRbclE83fJNgQwCmBu'
        'Uaeb6Zw3olMkekQPkxjqRmqfbLKRaJiHLjfrilZOzYbvTlq6mVb4vChSbcdRB5dXko3WDS2uNwtDblKn9a4nQN+Q8XjSjXEvExkChbo9ATQ98oJVRJzP3cQ/kdMSmR7zoItQKO28dpnKQhbrNM6TCTC1vLfVghEO'
        'O2bs4qO9sJEn09IG0FhIlRCWgoze4aO49GqBoPSzvyM6xJpBh9rxOg1Ct7W2CgRge8rVo8I8sZSy2NVYoBtQxBv6dLUzW2jDMhsJc0gJP7Gotu4qq4MCcnqCDKhdiGdbJEhoXG8QYjnaGihvqIGUN85e3sEpzqbA'
        'jAiWj1eL0thxp7O7Ow7/yHR1Mo9TNqVcHJ/P+xN1XO1nRxbCZKK1YxIuR1OUKach229cL0GzSSzazKLsTyYDjUWaOwmyMIrXSranjP1+jMyXCzeaArDlHrfjdE/Z0KiYixYsI2U2G52XToxqZuhhuKYXDtyHXIsc'
        'RYjuRZtGeqtHQMCfT6x5otBdPc+gYAtJzRZ1yJ2nZCeX8sMUncx9dTrdMWGq1/1uwhtF5XXcenkyCq4nOSjKbaoIZJk/SNbZl3aRKk9MJ2noeZkIEItGnDwmhFXIZu0sbs9BwTpSMULHc5Q/CmkXeaGCYNvQQULD'
        'mW0tFR63znTh666/H6MZT4xXS3oetdbGjOdjeWpksMSdtG107EKn1+PO2k1ko90flAUV2oEmTdhYqh39PI1OYzg2WjuLp4g8dpwVYZj1ZmWNHVcMVpt0M0b2y5zcLlvOTRo83dZRUNM+6OCFyrM6yuQc0B+mu73i'
        'HHZnGHTEvL/w0IPrx9zxeGiNrBqn6Ime0ewypfJwxWzn8ERQCgTEEAZvaWXLzIR13jurU6tvzpiFz06Sqo+XdAPv9GSbl9twmU/JaZNIk5yVgknAcqBnDQgYx9VTNPUBWN4bgXRykP488ZkkdOM9aCtShpgSjKCi'
        'AqlRy3QpHWwJ21LCgvViFj45Sn4gq4llZYGTnXCAGkkygrPzODC2S6gAnS2NwVS5wlcbeKPSfKDSsd4R/tLZuNt0gZtj+dSK81g629AcOZh1sJ4LLJEclHi8ovgdTcXmbh3j1DFK1nNqh0ky7/XUPuJCNvRHy3Ut'
        'q6qWNorZdQXt4ijiByd7z55X7Wwuy6FOgZaliBinNtZ6P+ZRitNlKLbl0Dl5wrzJrNClqpzWLBlhpOyUyespbHT0aTTSekofM2E/gia0gmLw0j/CqLg4l6lo0Ct4Nke8UMDdFQTSlKDuQGSELE3sD3mlkDtuEpI4'
        'mjUb0j7PR/j2pCmSmcBGpaV7Vttqpg6wnyHMM6RXogkhV0TQ4sp07O95trEsqCui5cQDVRKlR4nMhWnWUkRI8zC/nU/4KF/aFk8n+oLpimNsaGNJ4nAWPvuCdvb2a1oNDLPpA1RSpwtLU+yZm4vCenGASMmujpLq'
        'zojmFFuhVVoL+2zgeGieJdnnC5jZeLpGZAehztv2lMIQPTqbB95ecH2SJ4q8rXplS0uiMRY0b7+Xcvs8ns7TfbzTaSIJJDbAOAPTdKYNAQjUN67LYrgzXyXUnjNqWdwXE086Hwgz2xN7rxIPs/OGjmbj7iD6tm3O'
        'chYTQSAyNOJt51uzRgRZTQ27nq3XRr0jmJO0OnTVYbZhs7GxgXfH2iLsKFjQ5TLAIN8yIX3Gai7aMA3G7Qh9Pi3X+PxYyzvRDPYlecaJbo3meDY6O8dAksZMTlatpy+nwnxLtDhfj0xaHR0k1wdl+ogWlL2auJSx'
        'xe0JVietlm88QQfwcFaDJrBMQk0Oo5O8Hk2TLceTXJMl5ABGqfM8sR1kOplUkKxw8ESWaJP16eP0gA7/oz1LtkLdghbKouwRQumWsBQNVRw7AuVmcBPg8PGQm+HGpjbQTkjFEePPjtvZQbVJx9qjesKHZCOvWm/X'
        '9v2xPZ63HTEnG3qmrG3ZXVFrHmH6leiZJT4dq3VtNmMMGJMngnqSHfO67+ckv3cX2C4vJ7AomOeF6J9JC5plU3WyGrEKb+J6Njk0nI8I0wRHQf0ZK3tW8dEqgmcxbliieaiDhRWspDWluQy8UuNwrE5m8FSFKUqa'
        'LTI4m9LOKd3rJiQWCyuFqdMcRToEDsp9Z9pkr4AOaX/aIuN+CVrjfMqHBzcYKZGRpNkUPdBjWWsQE+eyNEfTHo1OUsdI6BKbWSIp4NC215aS6HtdXqQrHdbtnFu1ekiF+lpZ9HQAWdxk5QhbzKhNQo4KNcGUJDbm'
        'hLOj2pAjqW5xlKW4P0p4Qcym0qFCNBZZGpvC5Q87bKlQOYoSTb5dIDGEingqzkKDMjx9mkh20EfkTvLSyrSPVKUuq9Ran4kAaoVOPuHKzGoMbLFTSH/RpdWenZ54eSFztd/IVN0kiaEyByw0Z+ypH2/KTRiZZFHT'
        '7vl8oA+b3bwhtKMb2DBlsecjb+Z0tuBzSxWrEyz3vpKFcp4KeLvnBMnCLXXljD0pgrvdhjVnZKIDXHZuMdhZLIsltVmahZMXWRyFCyTUVvGoSCFP7aNJ6OfH+W6ukYy+w0aCE5Ho/hxpvTxRs5zM4FEIVaDBqujF'
        '0ZXS4FwtZLzFTp5FjEZp5xz9vTM6Q4ujYUSWTOW6zM10dM744fZUREgPL6qDgomj0MxxxqbYSJkrjTPi+uV6O9+3FVWImy1xsPykMHauN5raquv3+6pwJuF2zjG0uS53SWQdT3OYC1ZjqBFxMYPnYqX5Ob3qC8vQ'
        'jifKtSWfa5tu1e3J7Sz2GAfx/bplzQw10A1P5ZwJ07kn+dtAWG5SGlttMn5keUKwtG1DMMkI2nXm3JtMpqNG34/51BH1dpL3VkjOQ8WOTxo6QVSLIaFOp1F+phzKjgclF0q3k8XSkU1mF0HxfDSd6AFzHCEEse9S'
        'bAPFjYaJabeexXazKPFGZOisx0bdjpB80Ygg87A2vKbcNwmF1yFW5ra2mnAIgdmHZOdlSRBZKrbi1yMK9XAaOmJbbo7MxlLjO54kT+uVDMkCWxcII58PmIcdIM08hJblgiaKwqiAnZ6NbSQgoeiX3GovhWPb4GyA'
        'OcXVXHCFyomzna6WuwVAecqUpsrDnEFm7ZybTzfbwo77CFZ3RwzAHZYT9YQg2C6XSg+0R7JU4Gduyif2KLNMx453/YmgWXKELYy9R070o+EVjkp5bhXMtmfEXue8t4ArcZSvXZihZ/W5MVUZkdpDHsOei/TYpBcx'
        'I28jjsaEoqDWug3QwxJChXg028aGGQdzpE8BkOUbs88C2dodpozEC8cE9JNJAcsSe1TGc3uvYkGyNVMAMMacmOAuD4j7m2YF2v7ycD6ns3oB82gKmoW8PZ6mcTbemfQGEvcSb3lpxLO9hlbjvJfhvTbLRWJdojSB'
        'KiN+q3BZYs1Ds9bZ3dY9FBjKsLFnWiNSPmr9StpnWMOtFgdbl2223az9g7LhlrgNqu+55Ogd08YoBVFqW2JrexXhTQs16DwMts5+Ii6aQ0VMPBgSc+UMAOH6wJw6BFqVO8Hr7UV0ZGXJcoSGo0RxF/FyvXBbalWY'
        'HsqQeln4omUL1RFbyd6aqdIdJBGpcN5z3mnn0ahLM7AhoZOoMUytVDBMCVOns7wMt5B+1zY7crosFmVysoq82uiGrZYTnTuDhnSBrMoT4x3TvV0z5xrD5+jOOYtziYBzs19xzr5alGhGHpMjv1DWtcnvQbi0TSQx'
        '6TYsJp0/9qEsgwlVh6bkatZm5SghbGq1Bzk6i88rgE3K+Ww9O3TirPNz4yCs5uWB9HLHXLIbamLD+sTXeU+3d5a/XjTCAjVZZicSc1oHuZZeTeCGEbn16jjyBC+IZJrodllwRr3QaPqVw+UcE2olz4MmfNN0oK9s'
        'N3i2IdTS0B1pYqkaNlX4cDRL/O0GlVPywGO85VaIsaoqGE7lzGQkRpivkP4UTo9zq91q4yMj7BInT8eTnt/wQmToLuTCbI5hTHRoeadsCei4UJkoWh+j0boQpvJKadsttKxotWIdj1vylVdkOgZXBOyLHOWNZ3xk'
        'aIgE8vFqPK77xoWExGPR3OHLNAWtPyXs56KJg/xajlczzOg1RqIcvq4gazONfNcm0uSELP2VQPfa1l2JNdUX2lQVY2rHq5PENNQTwZVJkILIsWUOFnNPjxJhooaGnM86Gga1PMtPMITKyqZNIx8pkBwjc6sqUL/2'
        'Z7Wcou0h6vnznhUMCyQgMtsSyn5WLLL1usbMTDW0rszUxQpbu9lE4EDRFw/QhK8RY7ndMzh6pNdZgIfqviuJMuqkYg/Xm00AVXYticclSi31HQ3J493KVxL31KASlI0ScVKOlJmkbJHzOiK2cF4WDruAiV71RtuF'
        't5LbYBSmRAnR7QTCq+GxSGPOmSKbiuxIp3J7HWYprhiez5tVa+u4HFnyBrWIOLLD1t9Ho83i0Np9jcFRHS+XIFbHK1natjleeIIzTxJHrThXPreHA09kk624PK4av+6MMzzFN8UOpUyVKaSROi6QwE8dct2xku14'
        'uEproOF2sZF/HJGxyqAnP7fWvTNyALg8urOzMSXCvazMtcax5DJxCwYynHSXWmNv3wattd4SxDzcHIZn03Hz01QQQOYRk9kZNiktbApNJDL5tJcNjG7d2SFpjKkKIWhRLZktIvCkOEdQq9zPZ/AhtNEJORcXhKPN'
        'yiwvgOz+BOR1/3Q8rAlzFYdmi7KzxKurcjnXkCWRrXZmKZ4TutKP48rcVH14npQaax2j/ZLz6r1chPloeTqZm2BtGj7X8BmkT3cIaae+OiLLmRWB2EZ2K6ta1Zi3n3qZIZ5KkUFkQ2Y8ceTvVKvX0ZjwhQMTnM9z'
        'LJrtsABP2VyMdpkOivKhPpCQPdlRXaOQK2y0ZVYmSWbM3qyUzIFitjoSWtPQYm1TdluRMh5PF7yBdakKseG+swG64Ge4rHvNbMGWxDanKV05ZS2pyw57OiiUP4W5bVrHmtKg4ZIPFut9G7bWObfaI3HEGRmuygnL'
        'Kpu1RouIv1UxpptO4LFPDM+58fcjxTsStNW78YlxzxI84wychzCjk2cHEmV7C5/03Jn1EEI5IB2v7s6ieJxhyQmumYRz8XIraEhjnsJSOOc4behZWcwXSdateBZ2x6AAoLGi5im856bNfjkaY76QLxcqK4xgdzuR'
        'lmM/0LVRAAK5SII2IZN445jUkcK7aUtO58eVafRRD9GmtCD6bppOFzBuCtKIZy0RYc5ncTbR7c0+P1i5jK2q0m1NeawtecLXDsMzQMaHE2cIHunNzSpt9SIR530qxm61hre1I06A2o5+JLEJe6jJDTkitnEE2/lG'
        'PsW8DsP1MiurZcI159w7LecCZOw4hJWTQt0hy/MGI92jqQmmyEyPzPEwK5CVWfvZ1KOxTYWwkMJk5MaCq4yZhfTyUOGs3Y2DMJiTWW9Fh4aiqKf7v/76TTF01dCfJV7m9bunuzE+RlD05eqcAZfCJHfspH54/BH6'
        'zcP980yRaX7JMs+vi+6/3SGPv/32m5vYdX03y1OAkHxv7Qdt7XsPpp20PltVefX4+2934KcAq8Bqzw/uKr9s48p/6IY13+7c3PNvi+Lg7nLxLq7vsry506vWv94Zfio7rv2fTrpsv1HO8uPDjVTlN22VvT5H/8fr'
        'h2HN6x/Dr3Oe+T/axn38Edd5kFep3Ty8EPT8gfxzmntt4tdvtIeH+g+Pyf/r9vdVINCwPNyeof949/T2FP0Pc/dhCv+qzevqZ43V7x8vpMD5dxlICd9eFJHd3Sj+iBs/fWXh/bHD0/uvynwcFOfFbnNnZ97dwM7t'
        '8oWZ67T/bcz/cUT/1yvdl5+BxhvtP277/7wcEmfXM+C7f919vH33r6c7BB5+/pHgjY8rxbqpLgsq/wcIzARYwY0eqvs/7O8B/J388984+tf9t7uvdg6esgRG/Mfz3kn78czEz75eM8iCDbJ8ZTSOUtmb2YYfN08L'
        '4BnAJ4FnXN/m8MPB0asLfUX+Ik08+OLT4OiPPxl2YOuN6uObZr/g5hLL77g5xk10eWvEjwX4NY8T/yEAv3Jn/xTnP+jBVrzynvrjnX1RiG+nv3/QZGUfgUDXOz+G11t88oe70ZAIvuId7Ly43qf1g8Zv77D4cTXk'
        'ZeWPyD95cejXIPze7Xox9RcyM/yC1fRnmddkSp9x9++5GCL0jyGS/gTMA/Lvk8L17i3EkxxIdA25gYur7NeABzsvb8b4IV/+1AdXuq8v7wB5zp3ar7rLSz+e74EKBgqP7/b+eH4e9P38DIjcQ7GXf79u/P5uI/Sy'
        'Efzn/kfR31/2+yffvRhmsBlg6dtnikATw5r7x3d3hqB/fn58L+X13k3KonWS2H32h4z8cPn9svnblfWr3C5wxjCv+qEC+I3dNNXDy6r7W8K9H7L0hWlgo1uCu/MTkJmvK+wEhOkQjo/DwpsiL/dfYxS4XBCfBsVQ'
        'BsPrz39DUuLn7Gw7A8a+f6kQcR1ndWNnrv/wwu63i50e3wL+IuElxF8l+im33LgY3YEkQ33fgSTz/Oe/kW8gwoZEA/z9RuVDxr1o9u3eC0+fDv1Uo77Ka6++/D87+3b1jdyLS/1oi8KvQCQB13pWOUpjn+cUL7HM'
        '/c0jXnLP8zUaXqrxO2f4m/ryPhjXrGZI+od06J8K320uifB+cP3EbjM3ghGU/B7ldfP9YuLvduvFzfcO+Rvzf9r8WkXfR9FA4QO/F1avuOVazu8v+eSVqcEa79YMhGLXr2eRnYXAvy9CzgH4+VhQPhaT61agP3vI'
        '9JsqHlLb44fSeMtfn9b8ObAC/0T5PVG/SPI+9bNmDZJt/46fL7ROK8aSodbb+1dX/KTIn+HCe9FBiLf1cEJ293D/zjQpCP6B8ZuegVbA2V/dr25J4fEfiu/1vJdtGnDO4U0j3k1lTp4nn9Uw6CwBQUS1TQR0EQ+B'
        'fDPOUC2/PO/d9iTufH7gtTb9Kg7iD4b9vPgi1CzPGnDQV+v/6TCnjRPv76zFy9SC/YXNBk//z6w0WPVzCAwJ+RM3bRY3Q8Gvv1DdfyTOcXDVatXGfu36IM/+BxpMcvdAuRfW3y/79tNRbzp5S+0/6+WWo9wqr+vn'
        'y5u0nkFC9eIsrB8uxvp296qIW7a6wPULfHgu7CZ6yWf/++D39bs0OgBscGnw+OHOR6hzxdxP7wQDax5fE/wnjP2xqL3Lxjfo/tOu/wLiPn6i/pK8nkETUCTDS8SePkh7U8pr1NA3bQ1x+7JFuyKpq9e9eM+vCL6q'
        'FxDIj5lfacALL63Mhb/hQ9VmQ/+kf0X+ld/UzgCluvkv+H3Z8jW/vyD4nt+3DKpWeTjg21+SfZH++WKMu6cvFP2uw7hY7wtTPP2szisUvB35M/VXKX5J/U3Op5+Fv1B3hqDzqxrQ/ePP1/QPiH0U6s3FXzb8sAE2'
        'yLyHd9XEWOq8zD7rrKxKlM4+g8sMv1x8xta3Az7K9Z8cwLCqpGxldgngOrUEkQ9w+y/OeOncQYg9fOli8nCoXz99FPPb3UcDv6z6yOtbQrrlk8ugor4s/kTwYo5f7fa72BtSo+bmhf90D5I2gFNN/z0Pvt8If7/E'
        'Sf09zr6/vPjv+yWTfX99/d/9G71LplOH21STp7H7dCshLihKcdbmbZ30wJmbi29cbwL4/6LvW7bMkwTcfxkRgLJRXTHYZSxy0+3lfX9PV+1e0dHTZ5Tl3tDrZ5A1ANOhEj3df7niBQq8CXXjgGqebp++XZrkxL9e'
        'HHz+pQtRAaZ/+veAXX6/8nZpFp8+do6AgYtpn36aAvzz2OSvN7YuVgCnvXvH4a3E/n53D9z7O/C6L/6x5Bdr/vofGRDY7xU3vFz5BP6ePlXRT1j1ddcHjPkEX4+1gYmqegZa9uFIcNGu3AjAolqzu+uFiwJqGnDR'
        'gD/fyeJ7A26wkwuMGDh5E6fzK7CJBxgD3I/Pb0wUduzN7CS5nJ/mDtg6UPbA37dcW/U/45y6B9miCrs/kN8v0PiP+5sbf+z4qfXCGLKHdv/4JYkhbgd3vmGkrD1dYVFeD2Xcb2PvOlSA318NX69+iYiur8scVg7I'
        'd3Cvh8cfdQHi/OH+x/3jH/CfV5w99PaNHQ4xD/Led3iIlDfON2sF5DhO0d5PZ64zlc/TxVvldP2iuRuGROzlI4itYTRzafre62+IZNDlDT3cw8WlQSC/WOUSkffX2erTV73/NfZuEfD4MS4v6eLxM6hBvt3O/DCn'
        'vHYOX4w530Gu65tQn27b/7i/xt/9n9fxzMdlLwK9ZBoQZhlQ7DX3VF/y9zqr+QDFPjjbh2UfBz5XJj62L//rov0BltxV15HGICbA0teAuQmU+SAUhve9DmXmDY5e6AOWoZsfA0P8+BJk3mY3ly74NmX54aeO73mg'
        '0Ntv0B0Y7fHxly3ybeNr7v981C97/A8Lv9T9u97vuv/pdWL/S2f5D7331/Z+KSK/dt0PY6u/ZeZXcXI1/vWA4cKQczx/SDj/SOyLULj6xBfufbMT+HBV3/3V19885as9bxH0ed9LA/TtPfD7zzqk317m04NsYNdl'
        'wR9ftOPX4ewLIVB4fwJJN2Y+qvVvccHLuZcxzysT1/nOlxuG0fX3Fxm/xEi3bmEGiNlVXOfZ05ty3q26kXh6ofXtw6z+g51BfmnT1K76pyv6+Gr4cJnSD2q9TRZeepaX9vjpotZP44fPi94mGB9748te+WaQryh+'
        'ueAdtbufJx4vlfnL8cbTFw36Tw7x9GtP+fazPd5j6b/3oXfOOcsrX7shYtBjOon/9HrvKrn704pfKfHryceLGn411vgv0djjhzblAf7ZrZHH1wRxReZ+ClL8kGNert+q40dEdMEED8NLvH94bVrUD9e1wDXB7+dh'
        'WnHzwFs/kQPXfrj/NtTd34caDrBXfnzO7OzG5zD6/T/Z/eMPIOzwFdTffEnzr6e7998Jv8cv76/f/xqi/P4utrwhxyB/I9j/l+7jtcaAStY2Rdu8FJVfyPb/AMf/C0j++AtzDH0yiI4BD/hpXvVd7B8vNrncPUbA'
        'm1/WvKm4Brgb7AAw9uLTD69fyn97Wftma+Cdl+XAxPDnL/aG79O1vgYdEnsCHjp+2/XG1u3THwOR3/987/qDFMDBwQHPz0NJHb7rAujkGfTKcfb8fBs9v3f7oWB9ACoDdPeHo3+OkMff/i9tAscZcX8AAA==',
        validate=True)
    if len(compressed) > 200000:
        emit_failure('COMBINED_SOURCE_LIMIT')
    with gzip.GzipFile(fileobj=io.BytesIO(compressed)) as stream:
        payload = stream.read(32626)
    if len(payload) != 32625 or hashlib.sha256(payload).hexdigest() != '6f5843157166c2cc38d06443815254e497b83e9f61695c9d9f07a23e1e379eb3':
        emit_failure('COMBINED_SOURCE_DIGEST_MISMATCH')
    fd = os.memfd_create('ido0149-combined-observation',os.MFD_CLOEXEC | os.MFD_ALLOW_SEALING)
    pending = memoryview(payload)
    while pending:
        size = os.write(fd,pending)
        if size <= 0: emit_failure('COMBINED_MEMORY_WRITE_FAILED')
        pending = pending[size:]
    seals = fcntl.F_SEAL_WRITE | fcntl.F_SEAL_GROW | fcntl.F_SEAL_SHRINK | fcntl.F_SEAL_SEAL
    fcntl.fcntl(fd,fcntl.F_ADD_SEALS,seals)
    if fcntl.fcntl(fd,fcntl.F_GET_SEALS) != seals:
        emit_failure('COMBINED_MEMORY_SEAL_FAILED')
    os.lseek(fd,0,os.SEEK_SET)
    sys.argv = ['/proc/self/fd/' + str(fd),'collect']
    runpy.run_path(sys.argv[0],run_name='__main__',init_globals={'_COMBINED_OUTPUT_FD':output})
except SystemExit as error:
    if type(error.code) is int and error.code in (0,1,2):
        raise
    emit_failure('COMBINED_UNEXPECTED_EXIT')
except BaseException:
    emit_failure('COMBINED_MEMORY_RUN_FAILED')
finally:
    for handle in (fd,null,output):
        if handle is not None:
            os.close(handle)
