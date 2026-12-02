const express = require('express');
const router = express.Router();
const { protect, allowRoles } = require('../middleware/authMiddleware');

const prisma = require('../lib/prisma');
const { myGroupIds, myCourseIds } = require('../lib/scope');

router.get('/', protect, allowRoles('ADMIN', 'TEACHER'), async (req, res) => {
    try {
        // Enseignant : chiffres limités à ses groupes, ses élèves et ses cours
        const gids = await myGroupIds(req.user);
        const cids = await myCourseIds(req.user, gids);
        const mine = gids !== null;
        const inMyGroups = mine ? { groupId: { in: gids } } : {};
        const stuW = (extra = {}) => {
            const cond = { ...extra, ...inMyGroups };
            return Object.keys(cond).length ? { enrollments: { some: cond } } : {};
        };
        const byStudent = mine ? { student: stuW() } : {};
        const [
            totalStudents,
            totalGroups,
            totalTeachers,
            totalCourses,
            totalHomeworks,
            pendingHomeworks,
            totalPayments,
            paidPayments,
            recentHomeworks,
            recentStudents,
            studentsEnfants,
            studentsAdultes,
        ] = await Promise.all([
            prisma.student.count({ where: stuW() }),
            prisma.group.count({ where: mine ? { id: { in: gids } } : {} }),
            mine ? 0 : prisma.user.count({ where: { role: { in: ['TEACHER'] } } }),
            prisma.course.count({ where: cids === null ? {} : { id: { in: cids } } }),
            Promise.all([prisma.homework.count({ where: byStudent }), prisma.lessonSubmission.count({ where: byStudent })]).then(([a, b]) => a + b),
            Promise.all([
                prisma.homework.count({ where: { statut: 'RENDU', ...byStudent } }),
                prisma.lessonSubmission.count({ where: { statut: 'RENDU', ...byStudent } }),
            ]).then(([a, b]) => a + b),
            mine ? { _sum: { montant: 0 } } : prisma.payment.aggregate({ _sum: { montant: true } }),
            mine ? { _sum: { montant: 0 } } : prisma.payment.aggregate({ _sum: { montant: true }, where: { statut: 'PAYE' } }),
            // devoirs rendus sur les leçons (même forme que les anciens devoirs pour le tableau de bord)
            prisma.lessonSubmission.findMany({
                where: byStudent,
                take: 5,
                orderBy: { submittedAt: 'desc' },
                include: {
                    student: { include: { user: { select: { nom: true, prenom: true } } } },
                    chapter: { select: { titre: true } },
                }
            }).then(list => list.map(s => ({
                id: `L${s.id}`, statut: s.statut, note: s.note, createdAt: s.submittedAt,
                student: s.student, task: { titre: s.chapter.titre, type: 'DEVOIR' },
            }))),
            prisma.student.findMany({
                where: stuW(),
                take: 5,
                orderBy: { createdAt: 'desc' },
                include: {
                    user: { select: { nom: true, prenom: true, createdAt: true, avatarUrl: true } },
                    enrollments: { include: { group: { select: { titre: true, audience: true } } } }
                }
            }),
            prisma.student.count({ where: stuW({ group: { audience: 'ENFANT' } }) }),
            prisma.student.count({ where: stuW({ group: { audience: 'ADULTE' } }) }),
        ]);

        res.json({
            totalStudents,
            totalGroups,
            totalTeachers,
            totalCourses,
            totalHomeworks,
            pendingHomeworks,
            totalRevenue: totalPayments._sum.montant || 0,
            paidRevenue: paidPayments._sum.montant || 0,
            recentHomeworks,
            recentStudents,
            studentsEnfants,
            studentsAdultes,
        });
    } catch (err) {
        res.status(500).json({ message: 'Erreur serveur', error: err.message });
    }
});

module.exports = router;
