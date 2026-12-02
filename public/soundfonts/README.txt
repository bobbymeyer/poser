basic.sf2 and full.sf2 are cut from "The Ultimate Wii Soundfont" v1.1 by Mr.Sanic
(https://musical-artifacts.com/artifacts/542), whose licence is listed there as "gray":
its samples come from Nintendo's Wii software and no licence to redistribute them is
stated. Replace both files if that becomes a problem.

To rebuild them from the source file:
  node tools/trim-soundfont.mjs source.sf2 public/soundfonts/basic.sf2 basic
  node tools/trim-soundfont.mjs source.sf2 public/soundfonts/full.sf2 full
