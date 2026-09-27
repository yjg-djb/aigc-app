#!/bin/sh
# Apply the pinned, tested API repair; stop immediately if staging or checks fail.
set -eu
cd /home/ecs-user
controller=native-admission-rollout-v1.py
printf '%s  %s\n' \
  '8ed90fad7c24dd24123106763a74dcdb69c992f5ac9a891f09d536b2bd86eed0' \
  "$controller" | sha256sum -c -

sudo python3 -I -B "$controller" stage
sudo python3 -I -B "$controller" check
sudo python3 -I -B "$controller" apply \
  8eea5fff3060c8ab33ebf46df3c8ed5d6fde392a6146d9c14e282613f7c47e5a
