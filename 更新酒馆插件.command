#!/bin/zsh -l
set -e -o pipefail

cd -- "${0:A:h}"
destination=${AIRPCOMBAT_TAVERN_EXTENSION_DIR:-"$HOME/Tavern/SillyTavern/docker/data/default-user/extensions/AIRPCombat"}

if [[ ! -d "$destination" ]]; then
    print -ru2 -- "找不到酒馆里的 AIRPCombat 扩展目录：$destination"
    exit 1
fi

print -r -- '正在构建 AIRPCombat 酒馆扩展…'
node apps/sillytavern/build.mjs

print -r -- "正在同步到 $destination"
git ls-files -z -- manifest.json apps/battle-ui apps/sillytavern ':!**/.DS_Store' |
    rsync -avc --from0 --files-from=- ./ "$destination/"

print -r -- '更新完成。战斗结束后刷新酒馆网页即可加载更新。'
