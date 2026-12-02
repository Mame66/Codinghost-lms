// ════════════════════════════════════════════════════════════
// Périmètre des enseignants
// Un enseignant (TEACHER ou TEACHER_VIEW) ne voit que :
//   - les groupes où il donne cours (ou qu'il supervise),
//   - les élèves inscrits dans ces groupes,
//   - les cours assignés à ces groupes (et ceux qu'il a créés).
// L'administrateur voit tout : les fonctions renvoient alors null.
// ════════════════════════════════════════════════════════════
const prisma = require('./prisma');

const isAdmin = (user) => user?.role === 'ADMIN';
const isScoped = (user) => ['TEACHER', 'TEACHER_VIEW'].includes(user?.role);

const forbidden = (message = 'Accès refusé') => Object.assign(new Error(message), { status: 403 });

// Ids des groupes de l'enseignant (null = tous)
const myGroupIds = async (user) => {
    if (!isScoped(user)) return null;
    const groups = await prisma.group.findMany({
        where: { OR: [{ teacherId: user.id }, { supervisorId: user.id }] },
        select: { id: true },
    });
    return groups.map(g => g.id);
};

// Ids des cours visibles (null = tous)
const myCourseIds = async (user, groupIds) => {
    if (!isScoped(user)) return null;
    const gids = groupIds || await myGroupIds(user);
    const [linked, created] = await Promise.all([
        gids.length
            ? prisma.courseGroup.findMany({ where: { groupId: { in: gids } }, select: { courseId: true } })
            : [],
        prisma.course.findMany({ where: { createdBy: user.id }, select: { id: true } }),
    ]);
    return [...new Set([...linked.map(c => c.courseId), ...created.map(c => c.id)])];
};

// Filtres Prisma prêts à l'emploi ({} pour l'administrateur)
const groupWhere   = (ids) => (ids === null ? {} : { id: { in: ids } });
const courseWhere  = (ids) => (ids === null ? {} : { id: { in: ids } });
const studentWhere = (ids) => (ids === null ? {} : { enrollments: { some: { groupId: { in: ids } } } });

const canSeeGroup = async (user, groupId) => {
    const ids = await myGroupIds(user);
    return ids === null || ids.includes(Number(groupId));
};

const canSeeCourse = async (user, courseId) => {
    const ids = await myCourseIds(user);
    return ids === null || ids.includes(Number(courseId));
};

const canSeeStudent = async (user, studentId) => {
    const ids = await myGroupIds(user);
    if (ids === null) return true;
    if (!ids.length) return false;
    return (await prisma.enrollment.count({ where: { studentId: Number(studentId), groupId: { in: ids } } })) > 0;
};

const canSeeEnrollment = async (user, enrollmentId) => {
    const ids = await myGroupIds(user);
    if (ids === null) return true;
    const e = await prisma.enrollment.findUnique({ where: { id: Number(enrollmentId) || 0 }, select: { groupId: true } });
    return !!e && ids.includes(e.groupId);
};

// ── Cours d'un élément (module, leçon, tâche, ressource, question) ──
const courseIdOf = {
    course:   async (id) => Number(id) || null,
    module:   async (id) => (await prisma.module.findUnique({ where: { id: Number(id) || 0 }, select: { courseId: true } }))?.courseId ?? null,
    chapter:  async (id) => (await prisma.chapter.findUnique({ where: { id: Number(id) || 0 }, select: { courseId: true } }))?.courseId ?? null,
    task:     async (id) => (await prisma.task.findUnique({ where: { id: Number(id) || 0 }, select: { chapter: { select: { courseId: true } } } }))?.chapter?.courseId ?? null,
    resource: async (id) => (await prisma.lessonResource.findUnique({ where: { id: Number(id) || 0 }, select: { chapter: { select: { courseId: true } } } }))?.chapter?.courseId ?? null,
    question: async (id) => {
        const q = await prisma.qcmQuestion.findUnique({
            where: { id: Number(id) || 0 },
            select: { chapter: { select: { courseId: true } }, task: { select: { chapter: { select: { courseId: true } } } } },
        });
        return q?.chapter?.courseId ?? q?.task?.chapter?.courseId ?? null;
    },
};

// Middleware : refuse l'accès si l'élément n'appartient pas à un cours de l'enseignant.
// ex. router.put('/modules/:id', protect, ..., courseGuard('module'), handler)
const courseGuard = (kind, param = 'id') => async (req, res, next) => {
    try {
        if (!isScoped(req.user)) return next();
        const courseId = await courseIdOf[kind](req.params[param]);
        if (courseId === null) return next(); // inexistant : la route renverra 404
        if (await canSeeCourse(req.user, courseId)) return next();
        return res.status(403).json({ message: 'Ce cours n\'est pas assigné à vos groupes' });
    } catch (err) { next(err); }
};

// Vérifie qu'une liste de groupes appartient à l'enseignant
const assertOwnGroups = async (user, groupIds) => {
    const ids = await myGroupIds(user);
    if (ids === null) return;
    const bad = (groupIds || []).map(Number).filter(g => g && !ids.includes(g));
    if (bad.length) throw forbidden('Vous ne pouvez utiliser que vos propres groupes');
};

module.exports = {
    isAdmin, isScoped, forbidden,
    myGroupIds, myCourseIds,
    groupWhere, courseWhere, studentWhere,
    canSeeGroup, canSeeCourse, canSeeStudent, canSeeEnrollment,
    courseIdOf, courseGuard, assertOwnGroups,
};
