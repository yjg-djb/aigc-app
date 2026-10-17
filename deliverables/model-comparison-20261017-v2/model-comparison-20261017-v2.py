"""IDO paid model comparison 2026-10-17 v2 (host side; pairs B and C only). Upload to /home/ecs-user/ and run as root.

  check    zero cost: verifies host, runtime, images and the embedded harness inside the live agent image
           with no network; proves the key is readable as the service user, then wipes it unsent.
  launch   one shot: starts the paid run as a transient systemd unit; refuses if it ever ran before.
  status   prints the unit state and the last progress lines.
Paid calls are capped inside the harness (per model pair: 24 images, 30 visual checks; 2 pairs). The Ark key is read
only from the runtime's protected credential, passed once on the container's stdin and never logged.
Never touches the business database, live tasks, live containers or live configuration; no mobile build.
"""
import base64
import gzip
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import socket
import stat
import subprocess
import sys
import tarfile
import time

ID = "34bcd68236c945dcaa6c181b1d505867"
RUNTIME = Path("/srv/ido-mobile-candidate-v1/mainline-ai-20261017-v1")
RUNTIME_MANIFEST = "645b42082864fbae73ded5fa16f42358b54bcfb1663c002df2cb13bc42c76c2e"
AGENT_IMAGE = "sha256:ba9864869e301d3b1cc14641df792b4792f806ede6f7f6846564b3712e632b71"
PERSON = "operations/ai-digital-model-v1.png"
PERSON_SHA = "079c8876216e8e504ca8630082655f565ff44ccf033b45357a0b7e4648136847"
NAME = "ido-model-comparison-20261017-v2"
PRIVATE = Path("/var/lib/" + NAME)
RESULT = Path("/home/ecs-user/model-comparison-20261017-v2-results.tar.gz")
DOCKER = ["/usr/bin/docker", "--host", "unix:///var/run/docker.sock"]
KEY_CHARS = frozenset("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-")
HARNESS_SHA = "06bbf1a58384c42a9145a3e3a6196cf7c2cf75c7f33f6d89d09204ea13f3a900"
CASES_SHA = "b429fbbbf396298d8ca5a6d5953bf95f6ac61bb1ab5d07014f8c762e136088fa"
HARNESS = gzip.decompress(base64.b64decode("H4sIAAAAAAACCr1c3W/jxnZ/11/Bsg8hNxTXdjZ7cxUogONVNr436zVkb4JWEAhaHFlcU6TCoWS7hoD73AL3sS8FGlxcFCjQl/vUx/avSS76X/R8zJAckpKdbdLFwhLn48zMmfPxO2eGsm37PIwja5lFIrFm2XIV5rHM0oFVLIQl0us4FR9JKxch1MLfIs5SK0wjK4rlKgnvrXmS3UprnUYihy65EIrUKoxz6fd643UqrSxN7q04lXEkrBCbZbfhLXSeZWkRwgi5JYswL0RkzfNsSUMn8QbaXou0sOIlfFoOTwb6IJHCeh6uVq5vjUUY4QDC+t3F27Negk1girKI4tRykNJxfmPdiHvPSrNiEafXlkiksKSA5RSuh4Ol1iyUQvrvpVocdoPVFfMsX8Lqk3gmUgmzi8Q8XCeFXuIiK7IezRg4E/VplctsnRbSt0Ybkd8jFyIgniTWdSYkrXx9vYAxgBv9pVhm0OZ9ts5TYO9tXCysRZhH1krkfeQf9FxJXoQMl7D0JIyXPZwgblQiCkEczMNZYYWSZ51n0XrGu5TA1oTpTOgR3M+B+bmYr2EpnjUP4wSWlOWwebmQWbIRaqqxtFIB04e2RR6LyO99l8cFTJ82QhKHoAcwQrGsyKzn2brwrTPqVmTr2ULwfK7WEnZESisKi/AKuOzxzhahvJE4OD3BKubx9Ton8fJ7tm334uUqy3FZ9+kszvQjUnj5Qj8tQrlI4iv9iHPR3+W91F+LeCl4l9Zr2A1V+u7d6SuPSl70etDaX4XFwgcZFXnhHHiWjfJlu71yrKJY3VnW34IUfR8OrNGLg6MeU4V2Pgmq9FlDYEGq04l6PiY5Njs3+7KUq46n+PCkXmnBKsLd6GkMewFy/pTuyzCFb7nuT13eqLL9PVcgAfCFDYLqfl4re8romzCJI4PCKyHj6/TbsnwvFeJYAC2EEhxQl2KdN5gopShOVMUOQqyI5e4FoERzUA7Z3MZzLr8Q+QYsggfsfkM9m/VFtmcsNB3Svw4LgRZQjfAGS1+rsv0943STzWi90uh9rNV9lOdZ7nHhCVoMD4w16G3xCGFY9QYMNFjtECymloj8hgidq8on00DdDMTySkQR2lxF7msoHenCJ9Is7lfCXCpsZ3gVJ3Gxk1d16fQl71eXlKqtfBoZ2lZFBNwa2pU6rUswaXu3XoJVXIbdqkMiZJAbi+/XezatIlYafINUTSZVvSLoWe2q03S1fnQkNtnGILjkR+ZJvfwsR48Angr4o0lg57f18r0UDO5rxXuU5bdZfkMIpVJuXVSuZDw6vjz9dhScj9++endyefr2LDg5vhy9fjv+u8fJKlCiaH2nykdc2vAW49FXo/Ho7GQUvB2fvj49u7CG1sRGxyIHz58DAoJO1/589g/F7M4HD29PkcI36E9enY5HJ5fB8fj3QYuK3zt9c/y6myhocj+cXfdnaf9KxO+RfpHJ+uMmS2YAfczhmODJ8fnlu/EoOP7mm7ffjV5V450fn45pnJ4F/x7sOLIHln1sg9dMwiuR4NNf//iXv/7jf2IRmWksirL1VZj1pRARbMay/2n/oA/i2z96efDy6DNsuoklSGOjbf+of1hvt/WMYb80hv3xv//jf/7ww09/+vOjI88TsEVI87eHn+4fGwyN0A0bg5+Yg//xhx//5b9++vc//fiv//TxT//8l5/+/Ieffvi3X4wHjXlMe9+cvjm9xI14KAc4elEn8cnBFvf0HGws4snPrcMjRl4eIuhlBmqLyDkXhDZFOFv4vfG7M6DoMF9PbBcJbI4GRMA6LpEnAKnU2hxaztHB0cv+4UH/8DeAL78kcHiiweXtAj4QB0LXVNwybpbWrQCNBTRu3YsCYozwKkGQeTk+Prs4fzu+hOHPMlaftwipKRwAn5dYEcDlfI3g+b2YFdKMUQApwnMRz6yNSKMMVssoFvw/RgSEosHcixyikh5AaQCl4EhWIvodw+MB7SxgT3Kaz9sQO5tb58CyazDS5IZUPw85wRDCq4F4wu7IjZBRdZJd+whsaRQIJKwgiNO4CAJHimTuWv0vaNU8C/yHxT5idWODD+r7e7A1W69g4aDUA3D4s2LCEJe+gon1rOwKuTadIr1GR5yhHAAYl8Wks8NkanYQCDJ+Vo8yHAliXJFNstCvIs4+CtLhweFvbLNftlLwTgbgK2Y3cr1UAsKspAiBGErhEXETtiQCPwoAwQPhJv8UyEV49OnLgUXzXGUQ093Xy2gDKsxUbcOsAhvDkqxflZYN43m1ZZOqfmp9MbRYU+ul1QDmJvgokmnkPNhVY9jp6gH2H1xFsZZoIlQ0F0A1qivqtk3LccqZYhmw3N26xoh5GEMU3IEcHVvlAlBoqxhS3C3CtQS9t922hBrL/XhoHVbcQ2YC4yrOOgxGqwnScEG0Xq4c/Dq0MY6zXbe5dSpac1y3U+gnNBS4txuRkojvYWCIQUFwE6doxMuJVKWewSp7AxIapkW9bRV1BKr2EfbztmGOA1ogdIR1gwnM0njmuJU2QsgNRkVF+k35VhZJiTi1GRg4PxczEa+KDmMCs8lRgOsc81fZyqlxzTVbT2wpwPZF0kZ25tkapLI5cauPCaCwcKgHESyXiTt41KbJsosk7dKX2M1Wa4nWjsblJflUsktWUPeMhpzjISNRU0/dpK7Sw2ZI4X97egEY0NRPNa1cbGJxa8wLYm3Azr3dikxd3crsz5JMil02fw4wmLcKfIqxVxArgy447gDd4sUKw2J0LlXuBkQcU0+Y2mlkbzoW8ovu7I7draZmP2LrFIu6tNqfJSLMHeBfD5mnQjnp3Ih7bcoBlwxqXg7+TD2d8hqYLt5lTuvge2jE3Q7PoIpZh93hqgO2yK3T8XNxDW4Qasq+jXoQEuE05Wz05svRq1enZ6+9aswygEaTQTR0AcymGYs74SoOgBFDym5yNoQUZIg8mSjIAMxgvGDUKQhRcWr4XqMZkC8MucHYXacQWk3C/LqPBdOakZoDgkNXnuUxoC85bAUlej66gRGiVDMK7wJWoIAskBy+ODg4KN0zSDE2G35S2WMUU+gRKAEeHh4d6KGaVZ8gJUBuqcTYbFjCS+YrTwww5bBksTbqLWABup7lkYgc5ZDcSmFBcE1LoQx4eBvGRTlI2bGyc3czsSqsEX1QtlZiGWn3V/EdpmJhtxhAfn15eW6xZlEm/XMFcHHiYOW0toc66QplDM9M1VcbrKBbhTNqXktN01+KIsSELXCkcGzlwkjtTaeq21eFbKdM/0k+1HC53ePUmuBIldftbt52wdCtPTAtF30uiLADLHb9IEjDpQgCXA0wGeqAXljA+qFaF3pkmXEeGEtfaMRltsSqQNk83aE9g6WQksG75J7uZHD48mCKLqk9K7T8jg26rtWcUBmiuw6wBq6v9HRdAK9n2JBSwNl/kUy31B2YvMiiPmwGFEy77Zwm+BQzR5rvVXNoWbj93dkb7+sP7hAPRzinrI5vwPMssiSSqFZVDikSKPJguGJQlOftDJ9RT5EcnU6AVGI+XamTTpkPjWy5ch6qsuJUOyPvqPW6O3oYZwa6sbcjB+3sS0EDUt41SHW+UI2AMuRZrIQqkz5spdCdhiHvsq+u9ly1NOewfThQjYz6HeciAK+wDpOAUdbwMgdDYi3jNJjDfqMwBBJkVgwP/M8OuCIEq0Ahf72m1IJfYClezdftJtTh/Tr50r0XdT7taNJ5LPJ0/qnyp3DP1d6xlpcdtlK1jpnodNSEXa+dmdXhmjovDvaqT6PRPh4pP1ufqNeV2ncaNL29qXuna/4IPiswMBfFbOGs86RKG1zdF0IyDACTDlU+IWWJJsSx0WMN7BpmUFPns0z/6uWLSKDLcajjCgTdsT2w94fu5HDqaqqYLgvTe6dBnRGG9bFlPwdfgOGDKoH/hnzXx6fQ/1t01CriX6fibiVmlNWjY0gmokJ9XjtntvAU1D/GgpMkRiFUqGv4EoRqnqFzAvmLQBpnhRx+FSZ44lvka4jiRbqpCtragaZ6RjTrnIJWqUR/xYCKG5D/B0a4rYY+rS0APii37Lj1ADARqVM2xbweEHOtL6zDl9Yz6/Dg6IX6GHSkSur8YiYVWWYlgI6F7Tb3tjmIDl/CjXDQzavYhUSDxYcEqZVI44kQ6zPwTY6N5+zPbdhvpAKY4O7KJs4twO8ltUCSn/1bPLh3cBhDax5sdBIASBQVmgE8In+oMWYrKOkCheqU3ecCrvcX4k7lcdytWhxWBLArzjLeuUAoHNQnopQD1oOdUIw/Z7XwsKzSEDDAqCE8tlIXwIuzOLbL0HC9XIb5fZDNlQF0+GMfYwmsEhjClighEJekIDlg71V3TqAqmKXSpjdCrChHvkIXEyE2IwuKXxpG1SyaZQt2JjbBTDDZEVn2gOxbvmFa6kgPJDiHjzUadrT8diMrVbeJAd8DCCQ8yXnMdDgJr7KmdAohJeBomi4zyzalgoJq4skEvk7JnMAXtCW0ZOCPeqRGeuMplkedc7qjbo/OHCpzuSNnbAjG5AE6bHgGEC7imDiMD+K8BKWmqZBNJLRMIYznbqk932FJy3iHpocdiEAZ0YDeDIc0s6laBwdGv/5CaBxzJX8zVNlDXgK1qK+Bp4ZtufOOVdRyhequllN3kIOWI9+VPsH7UFz6SCpFhWagDY8cO6vUnbryIRwcYWLraX6ZRff2tMx46BPt4a6z6ia13BiE8oMQVCXrSAwfUJ9wYzCEBdFfS4od7K0CJsi70r/UueXL9dUSnHHrqNupCA71wFWRZ6kRyjr17NWOFApxDSBjuO/sGY+VYKXDih07sp+epZYapIDgCfbVolAdMwMfJOzcjE4hK5pBuIrJ5oCVx6pPNVv0hbxhK1nNSA0P6Dq5Ju7EDAM55GuZ/VaygiHnoG2MKVtfHmogaZ+fVDbBKvOVg93ZSjVhxE1eFfUTMXrYqjngvTUYkCrUk2n3azVdxp99/1BRYk3kBBRFoJyMNtzIjnZdxMsLZCb98vLC40M0m3aNwhsB2oeWkZK1LRNOhsDcQ9fou6pnJ5hI237upGKkzTRJPGXlpP9EbBDm7cr2k4nc0L03sP4dMkiUGuP61ENyRmNX+q17TpxqwYm10zUGU76HMAszY9iU9pr3RBebHOSobFwdKbQRTI2GEdvZjc0I10U2FnMIxU7wDKA5PlZDT6wP6JBAzUTd5zTacllLxDpaeOT/lGSp0142Mfp8VqFu7rAnZ4r2qTQmHF/RGRr1mxxMJzbASnAPjQSXWrxKcyMDEV7P7QdKcX8URx9Nt/0HcjQfAW7BJ+1v/FV6bTM8NYmWC3ggaIoWBD7AoCA+xQNAPSfmBZYGKBTlJY/nSBkt0FUeizkePCqF5A4K73Fl7dxvXz74ciGU1Uni9MZahvdQtYIQ63PFA4uvBENYmwKcxWgBogQ6/7n3d7PsUalmdKttZd0iI+aond7R+IY9aqiDNkJ8c7hRyYxRUNrF28fowgz5xvTPRuR4UYQmfJVliaOmhzR51wwwy109y1E7CnKoOpQJUzOuV3kCRx0xDbqSCU+BSzyeflqJnG7TUwjE0EBynQJQ2YqvcqLEkZ5KkSCQ4GMR9HgqZtb5bnXGE6j5QgNO9FT1cgbfujquMkymlDXNTLVNHTEkmeUxTYvOzRGn6cFAFZn6dKuxGnpw1D1QWON8ngB3s2+SgXGqlF+lbq8A/aHAq5Z9kNt+lvZXeC+JM/x9tSt+gffh0UamwebI5cg4TunWP7GYfANd9VlkedFHsYlIbWqHITQc8ltDwQHvy4QKUFrrkHGgF4kH/DQyFD3Y+laQPqRCWFVOrBWqkRRQP0pK0je0aYMqaq6ZDy02rrI7bGEGdQuzpQBSBX07InVFxIjVGxO7DvMlekXoPHmwMSThJbd2DqtOI+INbeJg1+buOvrpWjKryoRt61SrzoQt77S5erP1tmOgxxjSoF9njGc9e+Y8mOa5GpKfp1u642OWaWDlbptTspVq48qfPVMPuKbwLqh5ZKg+3LI2IalHlYNwHd6bWoLlQ31AiQ/5FQrYzMjCy6msGKHFxkTo93uc4/PzgaVMi2XYEfeX0A/Fvv+PDX9kq7zd7KdVV2n9J6ih2h4jUtQGyQgSO+5vNyNVZO4HhFh6uA+NrpZ80FkzUXsMNMu0XYoU3Zm26xfP2jFar/Iiv1ystjtMUQKp4gySpf9LvPJkcsA0I3KUlIQyL/HoIRmr81iTXenJndffSK91YjKtj+orwtPWiAqS0c0OM8b1qyrKjAveNuPiUZxG4k6dAFKeKl0vCTjUQ+LyDDliNZeTweHUNfF8C+B/KFxXkqnQej0+oLF9PANo3EN6LLD7MChsgEoDNubrNMAFPHojiV4xrF2YnXaCQ0Uiya735a31K4NDMyfntA/vvOYxbP0GFU+1zPAphcH3Ocvru5xQBWsQq5cka2Ke3e6yNjNOJrF5gYE0XOy+MZPdVonAyitUZz5dqUw99Rm9Umgs4MlisHvgWjbKXoQ5vsAYCH0NY/eFkq3XunKoo48uO7FbVXBipVUuGaEjlPqOmnzg0bRgecqFK/8NU9f2baA5tv1Q7WnO8EM5Vu2YgX0eHUPexCj4QZoFteBQHafY27qQlled4Hu1XNAwwHvIPJvfbZjgKx1TuuHUFF4s1GIyaIoNh69qZujOqsDMXIHZUHG+PKSgW6GNQ7ra7IAuLoWJSpolOsVyI31+qbd+6RIg/Yz1t/s0xJwPhfS13tPWaZPhPweNo4lGa3Uv/ct7sE8IztZL5/BnzqV+tb08Y6SzLEeZUs4pgJWM9Zmxbdt/L/IM0LEs0PDNk/h6Qb6sfKWc7P0A04e5fvvS00ZR5Sf4RAOBGr4zbqWiQPxD30Ec6CUObRrppRggT29EDeqKX4kU1o/fnTUv/CszbNOS6N3xPsjJTOC9JZH3UfC0cjeMvNttmSckubIeX/8KpzP479c/lFnlsKcOIiEf+0mnrvutN0eYhdVhLP32AMr/Su0AbVW5T7Q9xt5otddn4CY/O+70KTFPYsD+2Inf7+ChoxOlmgdbMAfzZC0XfChTV+4DJdDLME4dU4gpmTHEN9h9+hUD/2o9n9NlmDDCOufFwW/VBWT+EQNoTJxKsjCSDjbhWpq+WakuEdDJknxe/eoBci2/sl0aREsYexEgYPbiYoXJ6r00QH48DYHnnYrHXHvKoHCibx1Mm7dVLu5lIZajO7wccz4aX7w9C9RLil8fn70evbLL0TVP6lEPCYi9bV3BqZkTV53s80sSSILvvIf5zfEq/r24b40AMkUH0FXekyAVHQ6rOjQX8ByvHHffgr4+Hp+NLi6C07Pzd5fw99vjb05xReU7A+is6PiiA3B1vEXw87QHNBFfacN7Ac+e0SiAY0Qq8eIBXbHgWzsNWW5ckSZ7Sj+v4bRvOjF8UT/lgK++L0TuPHPq0LmOYyrNq5CMKtcJCMLHLQPcaXddNddGtI1/Sn9Lv2WBOEtNEWbm1FdUFw5l/XNBb/yilOGvhIQF5eeirN/iryLf3xza1UtAxwVdB1ZhsD2P01guVHFtfl7bxvSaSS9lt+iiwWxyo65t8MUI9iKAlta1iyVnAL1qj5fq+AJ5q9yBXeZysGiVEJFlmK7nIV5IifGIY1v5c3PTWinA0h4rTmw7LzXVf1EEh7vDg2289gOjDe11Me9/1n3VqZRzh/fEUy26hNijIDcthoee/jGXISosEdPvWoL8EPKashzBvKscBAXluGZjLT9P4fRm2zUYh2M/Re0aLiTG10jVvXEETUGADiUIbGYP+hCBJobdjNv7X9X+IRDvRwAA"))
CASES = gzip.decompress(base64.b64decode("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"))


def stop(code):
    print(json.dumps({"status": "model-comparison-refused", "code": code}), flush=True)
    raise SystemExit(1)


def require(ok, code):
    if ok is not True: stop(code)


def sha(data): return hashlib.sha256(data).hexdigest()


def docker(*args, timeout=60):
    return subprocess.run([*DOCKER, *args], capture_output=True, timeout=timeout, env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin"})


def verify():
    require(os.geteuid() == 0 and socket.gethostname().split(".")[0] == "ido-staging-app-01", "WRONG_HOST_OR_USER")
    require(sha(HARNESS) == HARNESS_SHA and sha(CASES) == CASES_SHA, "PACKAGE_CHANGED")
    require(sha((RUNTIME / "ai-deployment-manifest.json").read_bytes()) == RUNTIME_MANIFEST, "RUNTIME_CHANGED")
    require(sha((RUNTIME / PERSON).read_bytes()) == PERSON_SHA, "PERSON_IMAGE_CHANGED")
    image = docker("image", "inspect", "--format", "{{.Id}}", AGENT_IMAGE)
    require(image.returncode == 0 and image.stdout.decode().strip() == AGENT_IMAGE, "AGENT_IMAGE_MISSING")
    running = docker("ps", "--filter", "name=^/" + NAME + "$", "--format", "{{.ID}}")
    require(running.returncode == 0 and not running.stdout.strip(), "COMPARISON_CONTAINER_EXISTS")


def stage(folder):
    """Readable-by-container copies of the inputs (container runs as uid 1000); the photo is re-verified."""
    person = (RUNTIME / PERSON).read_bytes()
    require(sha(person) == PERSON_SHA, "PERSON_IMAGE_CHANGED")
    for name, data in (("harness.py", HARNESS), ("cases.json", CASES), ("person.png", person)):
        path = folder / name
        with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o444), "wb") as out:
            out.write(data); out.flush(); os.fsync(out.fileno())
        os.chmod(path, 0o444)


def container(folder, out, network):
    return [*DOCKER, "run", "--rm", "-i", "--name", NAME + ("-check" if network == "none" else ""), "--network", network,
        "--read-only", "--tmpfs", "/tmp:rw,noexec,nosuid,size=268435456", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true",
        "--user", "1000:1000", "--memory", "1g", "--pids-limit", "256",
        "-v", f"{folder}/harness.py:/harness/harness.py:ro", "-v", f"{folder}/cases.json:/inputs/cases.json:ro",
        "-v", f"{folder}/person.png:/inputs/person.png:ro", *(["-v", f"{out}:/out:rw"] if out else []),
        "--entrypoint", "python", AGENT_IMAGE, "-I", "-B", "/harness/harness.py"]


def check():
    verify()
    folder = Path("/run/" + NAME + "-check")
    if folder.exists(): shutil.rmtree(folder)
    folder.mkdir(mode=0o755)
    try:
        stage(folder)
        result = subprocess.run(container(folder, None, "none"), input=b'{"mode":"check"}\n', capture_output=True, timeout=180,
                                env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin"})
        lines = [line for line in result.stdout.decode(errors="replace").splitlines() if line.startswith("{")]
        require(result.returncode == 0 and lines and json.loads(lines[-1]).get("status") == "model-comparison-check-passed", "HARNESS_CHECK_FAILED")
        key = read_key(); readable = len(key) > 0; key[:] = b"\0" * len(key)  # Proven readable; never sent anywhere.
        print(json.dumps({"status": "model-comparison-check-passed", "agentImage": AGENT_IMAGE, "runtimeManifest": RUNTIME_MANIFEST,
                          "harness": json.loads(lines[-1]), "paidCalls": 0, "credentialReadable": readable, "credentialSent": False}, ensure_ascii=False))
    finally:
        shutil.rmtree(folder, ignore_errors=True)


def launch():
    verify()
    require(not (PRIVATE / "out").exists() and not RESULT.exists(), "ALREADY_RAN_NO_RETRY")  # One paid run only.
    if PRIVATE.exists():  # A previous launch stopped before any paid call; keep its log beside the new one.
        active = subprocess.run(["/usr/bin/systemctl", "is-active", NAME + ".service"], capture_output=True, timeout=10)
        require(active.stdout.strip() != b"active", "COMPARISON_STILL_RUNNING")
        PRIVATE.rename(PRIVATE.with_name(PRIVATE.name + "-unpaid-" + str(int(time.time()))))
        subprocess.run(["/usr/bin/systemctl", "reset-failed", NAME + ".service"], capture_output=True, timeout=10)
    PRIVATE.mkdir(mode=0o711)
    me = globals().get("SOURCE")  # The hash-verified bytes the operator command executed.
    require(isinstance(me, bytes), "LAUNCHER_SOURCE_UNVERIFIED")
    with os.fdopen(os.open(PRIVATE / "run.py", os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o400), "wb") as out:
        out.write(me); out.flush(); os.fsync(out.fileno())
    (PRIVATE / "progress.log").touch(mode=0o600)
    result = subprocess.run(["/usr/bin/systemd-run", "--unit=" + NAME, "--property=Type=exec", "--property=Restart=no", "--property=UMask=0077",
        "--property=RuntimeMaxSec=9000", "--property=StandardInput=null", "--property=StandardOutput=append:" + str(PRIVATE / "progress.log"),
        "--property=StandardError=append:" + str(PRIVATE / "progress.log"), "/usr/bin/python3", "-I", "-B", "-u", str(PRIVATE / "run.py"), "execute"],
        capture_output=True, timeout=20)
    require(result.returncode == 0, "LAUNCH_UNCONFIRMED_DO_NOT_RERUN")
    print(json.dumps({"status": "model-comparison-launched", "unit": NAME, "log": str(PRIVATE / "progress.log"), "expectedMinutes": "40-90"}))


def read_key():
    """As the service user, exactly like the supervisor: systemd grants only ecs-user the credential ACL."""
    program = ("import importlib.util,sys;from pathlib import Path;"
        "p=Path(" + repr(str(RUNTIME)) + ")/'runtime/linux-ai-credentials.py';"
        "s=importlib.util.spec_from_file_location('ido_comparison_ai_credentials',p);"
        "m=importlib.util.module_from_spec(s);s.loader.exec_module(m);c=m.read_credentials(" + repr(ID) + ")\n"
        "try:sys.stdout.buffer.write(bytes(c.values['ARK_API_KEY']))\nfinally:c.close()")
    result = subprocess.run(["/usr/sbin/runuser", "-u", "ecs-user", "--", "/usr/bin/python3", "-I", "-B", "-c", program],
                            capture_output=True, timeout=30, env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin"})
    key = bytearray(result.stdout)
    if result.returncode != 0 or not 16 <= len(key) <= 256 or any(chr(b) not in KEY_CHARS for b in key):
        key[:] = b"\0" * len(key)
        stop("CREDENTIAL_READ_FAILED")
    return key


def execute():
    verify()
    require(Path(sys.argv[0]).resolve() == PRIVATE / "run.py" and not (PRIVATE / "out").exists(), "EXECUTE_SCOPE")
    key, frame = read_key(), bytearray()
    inputs = PRIVATE / "inputs"; inputs.mkdir(mode=0o755); stage(inputs)
    out = PRIVATE / "out"; out.mkdir(mode=0o700); os.chown(out, 1000, 1000)
    print(json.dumps({"status": "model-comparison-started", "at": time.time()}), flush=True)
    process = subprocess.Popen(container(inputs, out, "bridge"), stdin=subprocess.PIPE, stdout=sys.stdout, stderr=subprocess.STDOUT,
                               env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin"})
    try:
        frame = bytearray(b'{"arkApiKey":"') + key + b'"}\n'
        process.stdin.write(bytes(frame)); process.stdin.close()
    finally:
        key[:] = b"\0" * len(key)
        frame[:] = b"\0" * len(frame)
    try:
        code = process.wait(timeout=8400)
    except subprocess.TimeoutExpired:
        docker("kill", NAME); code = process.wait(timeout=60)
    require((out / "results.json").exists(), "RESULTS_MISSING_EXIT_" + str(code))
    with tarfile.open(RESULT, "x:gz") as archive:
        for path in sorted(out.iterdir()):
            require(path.is_file() and not path.is_symlink(), "RESULT_FILE_UNEXPECTED")
            archive.add(path, arcname=NAME + "/" + path.name)
    os.chown(RESULT, 1000, 1000); os.chmod(RESULT, 0o640)
    summary = json.loads((out / "results.json").read_text(encoding="utf-8"))
    print(json.dumps({"status": "model-comparison-finished", "exit": code, "result": str(RESULT), "resultSha256": sha(RESULT.read_bytes()),
        "calls": {pair["pair"]["id"]: pair["calls"] for pair in summary["pairs"]},
        "unresolved": {pair["pair"]["id"]: len(pair["unresolved"]) for pair in summary["pairs"]}}), flush=True)


def status():
    shown = subprocess.run(["/usr/bin/systemctl", "show", NAME + ".service", "--no-pager", "--property=ActiveState,SubState,Result,ExecMainStatus"],
                           capture_output=True, timeout=10)
    print(shown.stdout.decode().strip())
    log = PRIVATE / "progress.log"
    if log.exists():
        lines = log.read_text(encoding="utf-8", errors="replace").splitlines()
        print("\n".join(lines[-14:]))


if __name__ == "__main__":
    action = sys.argv[1] if len(sys.argv) == 2 else ""
    {"check": check, "launch": launch, "execute": execute, "status": status}.get(action, lambda: stop("ACTION_REQUIRED"))()
