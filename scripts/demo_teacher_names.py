"""Invented teacher names for the demo's timetable (src/demo-backend/academy-data.json).

The timetable the demo is built from lists the academy's real teachers; their names must not reach
the repository. Every name is replaced by an invented one; the kafedra, the subjects and the lessons
of a teacher stay (lessons refer to a teacher by position, not by name), and so does the gender the
surname shows. No invented name shares a surname with any real teacher of the timetable.

The file lists the teachers in the order the demo gives passport IDs: the demo teacher (AZ00006),
their colleague (AZ00007), then everyone else in Azerbaijani alphabetical order of the real names
(AZ00008...). The real teachers who become the demo teacher and the colleague are named in a local
file kept outside the repository: {"demoTeacher": "<name>", "demoColleague": "<name>"}.

Rewrite an existing file:
  python3 scripts/demo_teacher_names.py src/demo-backend/academy-data.json --local-config PATH
scripts/import-cedvel-demo.py calls anonymize() before it writes the file.
"""
import argparse
import json

DEMO_TEACHER = 'Elnur Bağırlı'
DEMO_COLLEAGUE = 'Rauf Səmədzadə'

MALE = [
    'Adil', 'Afiq', 'Akif', 'Aqil', 'Arif', 'Azər', 'Bəhruz', 'Cavanşir', 'Ceyhun', 'Elçin', 'Eldar', 'Elnur',
    'Elşad', 'Emil', 'Etibar', 'Fikrət', 'Fuad', 'Hikmət', 'İlqar', 'İlham', 'Kamil', 'Kənan', 'Mahir', 'Murad',
    'Namiq', 'Natiq', 'Nicat', 'Nurlan', 'Oqtay', 'Orxan', 'Pərviz', 'Ramin', 'Rasim', 'Rauf', 'Röyal', 'Samir',
    'Sənan', 'Taleh', 'Tural', 'Vasif', 'Vüqar', 'Yaşar', 'Zaur', 'Zahid', 'Ülvi',
]
FEMALE = [
    'Aygün', 'Aynur', 'Aytən', 'Gülnar', 'Günay', 'Xəyalə', 'İradə', 'Kəmalə', 'Lalə', 'Leyla', 'Məlahət',
    'Nərmin', 'Nigar', 'Rəna', 'Samirə', 'Səbinə', 'Sevinc', 'Solmaz', 'Şəbnəm', 'Təranə', 'Ülkər', 'Zümrüd',
]
SURNAMES = [
    'Abasov', 'Ağazadə', 'Axundlu', 'Bağırlı', 'Bəşirov', 'Cahangirov', 'Cəlilli', 'Dəmirov', 'Eyvazov',
    'Fərzəliyev', 'Göyçəli', 'Heydərli', 'İmanov', 'Kazımzadə', 'Kərimli', 'Qəhrəmanov', 'Qocayev',
    'Laçınlı', 'Mirzəzadə', 'Mövsümov', 'Nəbiyev', 'Novruzlu', 'Rüstəmli', 'Sadıxov',
    'Səmədzadə', 'Şirinov', 'Talıblı', 'Tapdıqov', 'Ucarlı', 'Vəkilov', 'Zərbəliyev', 'Zülfüqarov',
    'Əhmədli', 'Əsədov', 'Bayramlı', 'Cəfərli', 'Hümbətov', 'Mehrəliyev', 'Nadirli', 'Sultanlı',
]

ALPHABET = 'aAbBcCçÇdDeEəƏfFgGğĞhHxXıIiİjJkKqQlLmMnNoOöÖpPrRsSşŞtTuUüÜvVyYzZ'
RANK = {letter: index // 2 for index, letter in enumerate(ALPHABET)}


def az_key(name):
    """Azerbaijani alphabetical order (as localeCompare 'az')."""
    return [RANK.get(char, -1) for char in name]


def female_form(surname):
    return surname + 'a' if surname.endswith(('ov', 'ev')) else surname


def base_surname(surname):
    return surname[:-1] if surname.endswith(('ova', 'eva')) else surname


def is_female(name):
    first, _, surname = name.partition(' ')
    if surname.endswith(('ova', 'eva', 'qızı')):
        return True
    return not surname.endswith(('ov', 'ev', 'oğlu')) and first.endswith(('ə', 'a'))


def anonymize(data, demo_teacher, demo_colleague):
    """Puts data['teachers'] in the demo's order, renumbers the lessons' teachers and invents the names."""
    teachers = data['teachers']
    names = [teacher[0] for teacher in teachers]
    assert {demo_teacher, demo_colleague} <= set(names), 'the demo teacher and colleague must be teachers of the timetable'
    order = sorted(range(len(names)), key=lambda index: (
        0 if names[index] == demo_teacher else 1 if names[index] == demo_colleague else 2, az_key(names[index])))
    new_index = {old: new for new, old in enumerate(order)}
    data['teachers'] = [teachers[old] for old in order]
    for lesson in data['lessons']:
        lesson[5] = new_index[lesson[5]]
        lesson[6] = new_index[lesson[6]] if lesson[6] >= 0 else -1

    real_surnames = {base_surname(name.split(' ')[-1]) for name in names}
    fixed = [DEMO_TEACHER, DEMO_COLLEAGUE]
    assert not {base_surname(name.split(' ')[-1]) for name in fixed} & real_surnames
    surnames = [surname for surname in SURNAMES
                if surname not in real_surnames and surname not in {name.split(' ')[-1] for name in fixed}]
    pools = {
        False: [f'{first} {surname}' for surname in surnames for first in MALE],
        True: [f'{first} {female_form(surname)}' for surname in surnames for first in FEMALE],
    }
    used = set(fixed)
    for position, teacher in enumerate(data['teachers']):
        if position < 2:
            teacher[0] = fixed[position]
            continue
        pool = pools[is_female(teacher[0])]
        step = position * 37
        while pool[step % len(pool)] in used:
            step += 1
        teacher[0] = pool[step % len(pool)]
        used.add(teacher[0])
    return order


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('data', help='academy-data.json to rewrite')
    parser.add_argument('--local-config', required=True, help='JSON outside the repository: demoTeacher, demoColleague')
    args = parser.parse_args()
    config = json.load(open(args.local_config, encoding='utf-8'))
    data = json.load(open(args.data, encoding='utf-8'))
    anonymize(data, config['demoTeacher'], config['demoColleague'])
    data['source']['note'] = 'Kafedras are grouped by subject field here; the schedule project does not record them. ' \
        'Teacher names are invented (scripts/demo_teacher_names.py); cadets are generated.'
    json.dump(data, open(args.data, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    print('teachers renamed:', len(data['teachers']))


if __name__ == '__main__':
    main()
