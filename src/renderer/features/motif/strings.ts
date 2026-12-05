import { defineStrings } from '../../../shared/i18n';

export const motifStrings = defineStrings({
  en: {
    shuffle: 'Shuffle',
    faces: 'Face',
    faceOption: (position: number) => `Face ${position}`,
    colors: 'Color',
    colorInk: 'Ink',
    colorBlue: 'Blue',
    colorViolet: 'Violet',
    colorGreen: 'Green',
    colorAmber: 'Amber',
    colorCoral: 'Coral',
    colorRose: 'Rose',
    colorTeal: 'Teal',
    colorCustom: 'Custom color',
  },
  es: {
    shuffle: 'Mezclar',
    faces: 'Cara',
    faceOption: (position: number) => `Cara ${position}`,
    colors: 'Color',
    colorInk: 'Tinta',
    colorBlue: 'Azul',
    colorViolet: 'Violeta',
    colorGreen: 'Verde',
    colorAmber: 'Ámbar',
    colorCoral: 'Coral',
    colorRose: 'Rosa',
    colorTeal: 'Turquesa',
    colorCustom: 'Color personalizado',
  },
});
