/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        // 종말(cataclysm) 네온 팔레트
        ash:    '#0B0A0F',   // 딥 다크 배경
        ember:  '#FF4A26',   // 불
        plasma: '#B24BFF',   // 번개
        abyss:  '#23D3C0',   // 해일
        sulfur: '#CBF24B',   // 독
        soft:   '#B9B6C4',   // 보조 글자 (바탕 대비 9.9:1)
        line:   '#6F6A7E',   // 입력 칸, 단추 테두리 (3.8:1)
        bg: {
          dark:  '#0B0A0F',   // Ash
          panel: '#14121C',
          card:  '#1E1B29',
        },
      },
      animation: {
        'card-play': 'cardPlay 0.25s ease-out',
        'card-draw': 'cardDraw 0.3s ease-out',
      },
      keyframes: {
        cardPlay: {
          '0%':   { transform: 'translateY(24px)', opacity: '0.4' },
          '100%': { transform: 'translateY(0)', opacity: '1' },
        },
        cardDraw: {
          '0%':   { transform: 'translateY(-20px)', opacity: '0' },
          '100%': { transform: 'translateY(0)', opacity: '1' },
        },
      },
    },
  },
  plugins: [],
};
