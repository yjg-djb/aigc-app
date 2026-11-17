import pathlib,subprocess,replica_exec
P=pathlib.Path(__file__).resolve().parent
code="import sys,socket,unittest\nassert socket.gethostname()!='ido-staging-app-01'\nsys.path.insert(0,'/mnt/c/Users/pp/Documents/Codex/ido-account-deletion/ops/launch-release-20261112')\nsuite=unittest.defaultTestLoader.loadTestsFromNames(['test_execution_entry_dependencies','test_execution_controller_linux'])\nresult=unittest.TextTestRunner(verbosity=2).run(suite)\nraise SystemExit(not result.wasSuccessful())"
r=subprocess.run([*replica_exec.WSL,'/usr/bin/python3','-I','-B','-'],input=code.encode(),capture_output=True,timeout=180)
(P/'entry-fix-linux-test.stdout').write_bytes(r.stdout);(P/'entry-fix-linux-test.stderr').write_bytes(r.stderr)
print(r.stderr.decode(errors='replace')[-9000:]);raise SystemExit(r.returncode)
