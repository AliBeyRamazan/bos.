"""Builds src/demo-backend/academy-data.json for the journal's demo from the electronic schedule
project (pa-cedvel-son-seferli-main): its subjects (hours by kind of lesson and the number of
midterms from the MTP), rooms, the academic calendar and the whole autumn timetable. The
timetable's teachers keep their kafedras, subjects and lessons, but get invented names
(scripts/demo_teacher_names.py): real names never reach the file.

Everything comes from the schedule's canonical state (backend/data/state), which is only read:
the timetable is the current generation of all four courses (generatorData.json), with the MTP's
topic of every lesson. Dates: Monday of the first week + (week-1)*7 + (day-1).

The local config is a JSON file kept outside the repository (it holds real names):
  {"demoTeacher": "<name>", "demoColleague": "<name>", "nameFixes": {"<as the schedule writes it>": "<right spelling>"}}
demoTeacher and demoColleague become the demo's AZ00006 and AZ00007; nameFixes joins spellings of
one teacher that the schedule writes differently.
Run: python3 scripts/import-cedvel-demo.py src/demo-backend/academy-data.json --local-config PATH
"""
import argparse
import collections
import datetime
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from demo_teacher_names import anonymize  # noqa: E402

parser = argparse.ArgumentParser(description='Demo timetable from the electronic schedule project')
parser.add_argument('out', help='academy-data.json to write')
parser.add_argument('--local-config', required=True, help='JSON outside the repository (see above)')
parser.add_argument('--state', default='/m/Projects/pa-cedvel-son-seferli-main/backend/data/state', help="the schedule's backend/data/state")
args = parser.parse_args()
C = args.state
OUT = args.out
LOCAL = json.load(open(args.local_config, encoding='utf-8'))


def load(name):
    return json.load(open(f'{C}/{name}.json'))


NAME_FIXES = LOCAL.get('nameFixes', {})
fix = lambda name: NAME_FIXES.get(name.strip(), name.strip())

KAFEDRAS = {
    'Dövlət-hüquq fənləri kafedrası': ['Hüquq nəzəriyyəsi', 'Azərbaycanın hüquq tarixi', 'Hüquq-mühafizə orqanları [İT]', 'Beynəlxalq ümumi hüquq', 'Beynəlxalq xüsusi hüquq', 'Avropa hüququ', 'Maliyyə hüququ'],
    'Cinayət hüququ və kriminologiya kafedrası': ['Cinayət hüququ-1', 'Kriminologiya'],
    'Cinayət prosesi və kriminalistika kafedrası': ['Cinayət-prosessual hüquq-2', 'Kriminalistika-1', 'Məhkəmə ekspertizası', 'Cinayətlərin açılmasının və araşdırılmasının kriminalistik təminatı', 'DİO-da təhqiqat', 'DİO-nu cinayət-prosessual fəaliyyətində sənədləşmə', 'Məhkəmə mühasibatı'],
    'Mülki hüquq fənləri kafedrası': ['Mülki hüquq-1', 'Mülki prosessual hüquq'],
    'İnzibati hüquq və inzibati fəaliyyət kafedrası': ['İnzibati-prossesual hüquq', 'DİO-nun inzibati fəaliyyəti-1', 'DİO-nun inzibati fəaliyyətində sənədləşdirmə', 'DİO-da məxfilik rejimi'],
    'Əməliyyat-axtarış fəaliyyəti kafedrası': ['DİO-nun əməliyyat-axtarış fəaliyyəti-1', 'DİO-da əməliyyat-axtarış fəaliyyətində sənədləşmə'],
    'Humanitar fənlər kafedrası': ['Azərbaycan tarixi', 'Azərbaycan tarixi [İT]', 'Peşə etikası və xidməti etiket', 'Peşə etikası və xidməti etiket [İT]', 'DİO əməkdaşlarının fəaliyyətində pedaqogika və psixologiya'],
    'Dillər kafedrası': ['XDIAK', 'XDIAK [İT]', 'ADİAk'],
    'Fiziki hazırlıq kafedrası': ['Xüsusi fiziki hazırlıq', 'Xüsusi fiziki hazırlıq [İT]', 'Fiziki hazırlıq', 'Sıra hazırlığı'],
    'Xüsusi taktiki və atəş hazırlığı kafedrası': ['Atəş hazırlığı-2', 'Xüsusi taktiki hazırlıq-1,2', 'Hərbi hazırlıq - 1 [İT]', 'Hərbi hazırlıq - 3 [İT]', 'Nizamnamələr', 'Mülki müdafiə', 'İlk tibbi yardım'],
    'İnformasiya texnologiyaları kafedrası': ['Riyazi analiz [İT]', 'Proqramlaşdırmanın əsasları [İT]', 'İnformasiya təhlükəsizliyinin əsasları [İT]', 'Diskret riyaziyyat [İT]', 'Rəqəmsal transformasiya [İT]', 'Şəbəkənin təhlükəsizliyi [İT]', 'Bulud texnologiyaları [İT]', 'Əməliyyat Sistemləri [İT]', 'Müasir informasiya texnologiyaları', 'DİO-da informasiyanın idarə edilməsi'],
}
kafedra_of = {subject: kafedra for kafedra, names in KAFEDRAS.items() for subject in names}
kafedra_list = list(KAFEDRAS)

subjects_raw = load('subjects')
missing = sorted({s['name'] for s in subjects_raw} - set(kafedra_of))
assert not missing, missing
subjects = sorted(subjects_raw, key=lambda s: (s['course'], s['name']))
subject_index = {(s['course'], s['name']): i for i, s in enumerate(subjects)}

rooms_by_id = {room['id']: room for room in load('rooms')}
teachers_raw = [t for t in load('teachers') if t['name'] != 'Məhkəmə Ekspertizasının']
teacher_info = {fix(t['name']): t for t in teachers_raw}

generator = load('generatorData')
generation = generator['generation']
calendar = generator['motorData']['calendar']
first_monday = datetime.date.fromisoformat(calendar['semester_start'])
first_monday -= datetime.timedelta(days=first_monday.weekday())
date_of = lambda week, day: (first_monday + datetime.timedelta(days=(week - 1) * 7 + day - 1)).isoformat()
KIND = {'lecture': 'm', 'seminar': 's', 'practice': 'p', 'colloquium': 'k'}

stats = collections.Counter()
slots = {}
for lesson in generation['previewLessons']:
    course = lesson['course']
    kind = 'colloquium' if lesson.get('isColloquium') else lesson['lessonType']
    names = [fix(part) for part in lesson['teacher'].split('+')] + [fix(name) for name in lesson.get('coTeachers') or []]
    names = list(dict.fromkeys(name for name in names if name))
    teams = sorted({int(str(group).split('-')[0]) - (course - 1) * 100 for group in lesson['groups']})
    for team in teams:
        key = (date_of(lesson['week'], lesson['day']), course, team, lesson['hour'])
        current = slots.get(key)
        if current is None:
            slots[key] = [lesson['subject'], names, lesson['room'], KIND[kind], lesson.get('movzu') or '']
        elif current[0] == lesson['subject']:
            current[1] = list(dict.fromkeys(current[1] + names))
            stats['halves joined'] += 1
        else:
            stats['same platoon and slot dropped'] += 1

lessons = sorted(slots.items(), key=lambda item: (item[0][0], item[0][3], item[0][1], item[0][2]))
used = {name for _, (_, names, _, _, _) in lessons for name in names[:2]}
unknown = sorted(used - set(teacher_info))
teacher_names = sorted(set(teacher_info) | used, key=lambda name: name)
teacher_idx = {name: i for i, name in enumerate(teacher_names)}
room_list = sorted({value[2] for _, value in lessons})
room_idx = {room: i for i, room in enumerate(room_list)}
topic_list = sorted({value[4] for _, value in lessons}, key=lambda topic: [(0, int(part), '') if part.isdigit() else (1, 0, part) for part in topic.replace('Mövzu ', '').split('.')])
topic_idx = {topic: i for i, topic in enumerate(topic_list)}

votes = collections.defaultdict(collections.Counter)
teacher_subjects = collections.defaultdict(set)
for (date, course, team, pair), (subject, names, room, kind, topic) in lessons:
    for name in names[:2]:
        votes[name][kafedra_of[subject]] += 1
        teacher_subjects[name].add(subject_index[(course, subject)])
for name, info in teacher_info.items():
    for subject in info.get('subjects', []):
        if subject in kafedra_of and not votes[name]:
            votes[name][kafedra_of[subject]] += 0.5


def kafedra_index(name):
    return kafedra_list.index(votes[name].most_common(1)[0][0]) if votes[name] else kafedra_list.index('Humanitar fənlər kafedrası')


start = datetime.date.fromisoformat(lessons[0][0][0])
data = {
    'source': {
        'project': 'pa-cedvel-son-seferli-main',
        'state': 'backend/data/state (generatorData.json generation of ' + generation['generatedAt'][:10] + ')',
        'note': 'Kafedras are grouped by subject field here; the schedule project does not record them. Cadets are generated.',
    },
    'firstDate': start.isoformat(),
    'semester': [calendar['semester_start'], calendar['semester_end']],
    'pairTimes': [['09:00', '10:20'], ['10:35', '11:55'], ['12:10', '13:30'], ['15:30', '16:50']],
    'kafedras': kafedra_list,
    'subjects': [[s['name'], s['course'], kafedra_list.index(kafedra_of[s['name']]), s.get('total_hours') or 0,
                  [s.get('lecture_hours') or 0, s.get('seminar_hours') or 0, s.get('practice_hours') or 0, s.get('colloquium_hours') or 0],
                  s.get('midterm_count') or 0] for s in subjects],
    'teachers': [[name, kafedra_index(name), 1 if teacher_info.get(name, {}).get('civilian') else 0, sorted(teacher_subjects[name])] for name in teacher_names],
    'rooms': room_list,
    'roomInfo': [[room, rooms_by_id.get(room, {}).get('name') or room, rooms_by_id.get(room, {}).get('type') or '', rooms_by_id.get(room, {}).get('capacity') or 0] for room in room_list],
    'topics': topic_list,
    'calendar': [[event['start'], event['end'], event['name'], str(event.get('courses') or 'all'), event.get('event_type') or '', 1 if event.get('blocks_lessons') else 0]
                 for event in sorted(calendar['holidays'], key=lambda event: (event['start'], event['name']))],
    'midtermWeeks': [[event['course'], event.get('sequence') or 1, event['weekStart'], event['weekEnd']] for event in generation.get('assessmentEvents', []) if event.get('type') == 'midterm'],
    'lessons': [[(datetime.date.fromisoformat(date) - start).days, course, team, pair, subject_index[(course, subject)],
                 teacher_idx[names[0]], teacher_idx[names[1]] if len(names) > 1 else -1, room_idx[room], kind, topic_idx[topic]]
                for (date, course, team, pair), (subject, names, room, kind, topic) in lessons],
}
anonymize(data, LOCAL['demoTeacher'], LOCAL['demoColleague'])
data['source']['note'] += ' Teacher names are invented (scripts/demo_teacher_names.py).'
json.dump(data, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))

print('stats', dict(stats), 'teachers not in the schedule\'s list', len(unknown))
print('teachers', len(teacher_names), 'with lessons', len(used), 'without', len(set(teacher_names) - used))
print('lessons', len(lessons), 'per course', collections.Counter(key[1] for key, _ in lessons), 'dates', lessons[0][0][0], lessons[-1][0][0])
print('kinds', collections.Counter(value[3] for _, value in lessons), 'topics', len(topic_list), 'calendar', len(data['calendar']), 'midterm weeks', len(data['midtermWeeks']))
print('teams per course', {c: len({key[2] for key, _ in lessons if key[1] == c}) for c in (1, 2, 3, 4)})
print('kafedra sizes', collections.Counter(kafedra_list[t[1]] for t in data['teachers']))
