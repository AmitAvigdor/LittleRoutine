export function NurseryArt() {
  return (
    <svg width="0" height="0" className="absolute" aria-hidden>
      <defs>
        <symbol id="lr-bear" viewBox="0 0 100 100">
          <g fill="var(--fur)">
            <circle cx="19" cy="25" r="15"/><circle cx="81" cy="25" r="15"/>
            <g fill="var(--ear)"><circle cx="19" cy="25" r="8"/><circle cx="81" cy="25" r="8"/></g>
            <path d="M6 57C6 26 29 12 50 12S94 26 94 57C94 79 76 89 50 89S6 79 6 57Z"/>
          </g>
          <g fill="var(--ear)" opacity=".39"><ellipse cx="19" cy="64" rx="8" ry="4"/><ellipse cx="81" cy="64" rx="8" ry="4"/></g>
          <ellipse cx="50" cy="66" rx="18" ry="15" fill="var(--snout)"/>
          <path d="M44 60Q44 56 50 56Q56 56 56 60Q51 68 47 63Z" fill="var(--eyes)"/>
          <g stroke="var(--eyes)" fill="none" strokeWidth="2.3" strokeLinecap="round"><path d="M50 63V66Q45 72 42 67M50 66Q55 72 58 67"/></g>
        </symbol>
        <symbol id="lr-spark" viewBox="0 0 12 12"><path fill="currentColor" d="M6 0Q6.9 5.4 12 6Q6.7 6.7 6 12Q5.2 6.7 0 6Q5.3 5.3 6 0Z"/></symbol>
        <symbol id="lr-awake" viewBox="0 0 208 172">
          <g transform="translate(153 42)" fill="light-dark(#ffc959,#ffda91)">
            <circle r="18"/>
            <path d="M0-29v5M0 24v5M-29 0h5M24 0h5M-21-21l4 4M17 17l4 4M-21 21l4-4M17-17l4-4" stroke="light-dark(#e9a938,#ffda91)" strokeWidth="3.5" strokeLinecap="round"/>
          </g>
          <path fill="var(--cloud)" opacity=".64" d="M10 115Q4 97 30 90Q33 59 69 78Q92 70 99 108Q127 80 153 96Q173 64 212 84V167H10Z"/>
          <g transform="translate(42 22) rotate(7 50 50)">
            <use href="#lr-bear" width="110" height="110"/>
            <g fill="var(--eyes)"><circle cx="31" cy="55" r="4"/><circle cx="79" cy="55" r="4"/></g>
          </g>
          <path d="M-4 151C10 123 31 120 42 123Q51 108 73 120Q91 108 110 118Q134 106 148 120Q160 106 175 114Q199 92 217 111L217 168H-4Z" fill="var(--cloud)"/>
          <g fill="var(--fur)"><ellipse cx="65" cy="122" rx="15" ry="10"/><ellipse cx="124" cy="117" rx="15" ry="11"/></g>
          <path d="M0 157Q33 132 76 151Q102 131 142 147Q171 128 208 136V172H0Z" fill="var(--lav)"/>
        </symbol>
        <symbol id="lr-nursery" viewBox="0 0 208 172">
          <g color="var(--twinkle)"><use href="#lr-spark" x="41" y="28" width="12" height="12"/><use href="#lr-spark" x="71" y="50" width="7" height="7"/><use href="#lr-spark" x="179" y="42" width="13" height="13"/><use href="#lr-spark" x="11" y="101" width="8" height="8"/><use href="#lr-spark" x="111" y="15" width="8" height="8"/></g>
          <path d="M148 13C143 32 160 43 174 36C167 55 139 51 135 33Q133 20 148 13" fill="light-dark(#ffcf65,#ffd789)"/>
          <g fill="var(--twinkle)"><circle cx="86" cy="21" r="1.7"/><circle cx="18" cy="62" r="1.6"/><circle cx="195" cy="74" r="1.7"/></g>
          <g fill="var(--cloud)" opacity=".53"><path d="M126 122C118 87 150 65 176 87Q190 59 216 74V140Z"/><path d="M23 125Q9 98 41 92Q40 74 60 77Q72 62 95 76L103 120Z"/></g>
          <ellipse cx="133" cy="109" rx="58" ry="32" fill="var(--fur)"/>
          <path d="M106 117C119 78 162 73 179 92Q195 106 187 122Z" fill="var(--deep)"/>
          <g color="var(--sky)"><use href="#lr-spark" x="148" y="91" width="9" height="9"/><use href="#lr-spark" x="172" y="101" width="9" height="9"/></g>
          <g transform="translate(36 40) rotate(-13 50 50)">
            <use href="#lr-bear" width="100" height="100"/>
            <path d="M20 51Q26 58 32 51M67 51Q73 58 79 51" fill="none" stroke="var(--eyes)" strokeWidth="2.8" strokeLinecap="round"/>
          </g>
          <path d="M-4 151C10 123 31 120 42 123Q51 108 73 120Q91 108 110 118Q134 106 148 120Q160 106 175 114Q199 92 217 111L217 168H-4Z" fill="var(--cloud)"/>
          <g fill="var(--fur)"><ellipse cx="65" cy="122" rx="15" ry="10" transform="rotate(-12 65 122)"/><ellipse cx="124" cy="117" rx="15" ry="11" transform="rotate(9 124 117)"/></g>
          <path d="M62 128L61 132M68 127L68 131M120 123L119 127M126 123L125 127" stroke="var(--ear)" strokeWidth="1.8" strokeLinecap="round" opacity=".72"/>
          <path d="M0 157Q33 132 76 151Q102 131 142 147Q171 128 208 136V172H0Z" fill="var(--lav)"/>
          <path d="M0 149Q28 141 77 161Q99 147 130 160Q178 145 209 157V174H0Z" fill="var(--cloud)" opacity=".65"/>
        </symbol>
      </defs>
    </svg>
  );
}

export function BearAvatar() {
  return (
    <svg aria-hidden viewBox="0 0 100 100" className="routine-avatar">
      <use href="#lr-bear" width="84" height="84" x="8" y="10" />
      <g fill="var(--eyes)"><circle cx="32" cy="52" r="3.5" /><circle cx="68" cy="52" r="3.5" /></g>
    </svg>
  );
}
