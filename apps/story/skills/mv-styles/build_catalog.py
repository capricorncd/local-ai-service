"""Build the maintained, original MV style skills and Timeline prompt-skill import."""
from pathlib import Path
import json
import uuid

ROOT = Path(__file__).resolve().parent
CATALOG = json.loads((ROOT / 'catalog.json').read_text(encoding='utf-8'))
SOURCES = '''# 资料与适用边界

整理日期：2026-10-20。这组风格技能是本地创作方法整理，不是 MiniMax 官方风格列表，也不代表各风格已经采样验证。

- [Adobe：MV 制作](https://www.adobe.com/creativecloud/video/discover/how-to-make-a-music-video.html)：表演、故事和镜头覆盖的制作参考。
- [Adobe：分镜](https://www.adobe.com/creativecloud/video/discover/storyboarding.html)：把创意转成可执行镜头计划。
- [Adobe：匹配剪辑](https://www.adobe.com/creativecloud/video/discover/match-cut.html)：跨镜构图与运动的连接参考。
- [MiniMax H3 官方仓库](https://github.com/MiniMax-AI/MiniMax-H3)：生成模式与模型能力边界。
- [官方提示词规范](https://github.com/MiniMax-AI/MiniMax-H3/tree/main/.agents/skills/h3-prompt-writing)：执行提示词应按实际模型模式编译。
- [T8 社区](https://github.com/T8mars/minimax-h3-prompt-skill-T8)：参考其将动作、因果、镜头和结果写成可复用机制的方法；此处 24 个技能正文为新写内容，没有复制社区样例或将其改名分发。
- [ARRI 长镜头案例](https://www.arri.com/news-en/arri-trinity-only-option-for-pon-my-mind-)：空间调度参考。

研究资料用于形成方法，不代替歌曲试听、真实参考图与当前工作流验证。保留原曲的项目，最终混音复用原曲；模型生成的声音与原曲分开管理。
'''


def main():
    prompt_skills = []
    table = []
    for row in CATALOG:
        name = 'mv-style-' + row['slug']
        folder = ROOT / name
        folder.mkdir(exist_ok=True)
        description = f"为{row['fit']}设计{row['name']} MV 分镜，规划段落变化、镜头覆盖与参考素材；用于创作方案，不直接渲染视频。"
        body = f'''# {row['name']}

先取得歌曲范围、可靠歌词时间、已确认的人物／场景和用户的表演意图。听感、节拍和声部分配需要实际依据；缺失信息标记待确认。

## 视觉机制

{row['mechanism']}

## 段落发展

{row['arc']} 随歌曲实际结构调整，不机械按每句歌词切镜。

## 镜头与接镜

{row['coverage']}

{row['transition']}

## 参考与验证

需要的参考：{row['references']}

{row['check']}

输出一条概念、段落弧线和逐镜方案；每镜写时间范围、主体动作、景别、运镜、接镜依据、所需参考与未确认项。按用户当前审批阶段交付，参考缺失时不伪造素材绑定或已完成采样。

## 交给视频生成时

按当前目标模型的真实模式编写提示词；一镜只承载可验证的主要变化。原曲保留时，为镜头提供同区间音频并在最终混音保留原曲。设定图先读取嵌入的描述与一致性约束，不能把多视图布局带入叙事画面。
'''
        content = f'---\nname: {name}\ndescription: {json.dumps(description, ensure_ascii=False)}\n---\n\n' + body
        (folder / 'SKILL.md').write_text(content, encoding='utf-8')
        prompt_skills.append({'id': str(uuid.uuid5(uuid.NAMESPACE_URL, 'local-mv-style-v1/' + name)),
                              'name': row['name'], 'text': body, 'enabled': True})
        table.append(f'| {row["name"]} | {row["fit"]} | `{name}` |')
    router = ROOT / 'mv-style-selector'
    (router / 'references').mkdir(parents=True, exist_ok=True)
    (router / 'references' / 'sources.md').write_text(SOURCES, encoding='utf-8')
    (router / 'references' / 'catalog.md').write_text(
        '# MV 风格目录\n\n| 风格 | 适用歌曲／意图 | 技能名 |\n| --- | --- | --- |\n' + '\n'.join(table), encoding='utf-8')
    (router / 'SKILL.md').write_text('''---
name: mv-style-selector
description: 根据歌曲、歌词、人物参考和制作目标，从 24 种 MV 风格技能中选择主风格与辅助机制，形成可审批的分镜方案。
---

# MV 风格选择

读取 [风格目录](references/catalog.md)，先尊重用户已指定的角色、画风、原曲与制作范围。需要研究出处时读 [资料与边界](references/sources.md)。

依据实际音乐结构、歌词主题、表演／故事偏好、现有素材和生成难度，推荐一个主风格。确有帮助时再选一到两个辅助技能，说明它们各负责什么，避免多套美术同时竞争。只读取被选技能的全文，再写分镜；安装在同一技能根目录时按目录中的准确技能名定位。

提交主风格、辅助风格及理由，给出段落变化、视觉母题、逐镜动作、参考清单和待验证项。区分可靠歌词时间、试听判断和创作提案。歌曲提示词只是原始意图，不能作为实际 BPM、编制或男女声出现的证据。

先以整体段落安排镜头，再用 Karaoke 约束字幕和确有演唱的口型镜头。用户要求分步审批时，保存当前方案等待其确认，再进入图像与采样；不得把字幕时间当作已经验证的节拍点。

只截取歌曲一部分时保留其段落性质，不能自动编成完整歌曲谢幕。项目选用角色与乐器时，身份参考和实际演奏可信度分别检查。

技能是可复用的创作指令，不会自动扩展宿主应用的界面。Timeline 的 Prompt Skill 可导入包在维护源目录的 prompt-skills.json；每次选用只绑定相应条目，不把全部技能一起开启。
''', encoding='utf-8')
    (ROOT / 'prompt-skills.json').write_text(json.dumps({'schema_version': 1, 'prompt_skills': prompt_skills}, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({'style_skills': len(CATALOG), 'selector': 1, 'root': str(ROOT)}, ensure_ascii=False))


if __name__ == '__main__':
    main()
